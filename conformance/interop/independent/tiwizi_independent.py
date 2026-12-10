#!/usr/bin/env python3
"""Independent implementation of the Tiwizi v0.1 verification/issuance algorithm (eddsa-rdfc-2022).

WHAT THIS IS
  A small, separately written implementation of the W3C VC Data Integrity `eddsa-rdfc-2022`
  algorithm and the Bitstring Status List check, in a different language (Python) on a different
  JSON-LD/RDFC library (PyLD) and a different Ed25519 library (PyNaCl / libsodium) than the
  TypeScript reference (which uses jsonld, rdf-canonize and @noble/@digitalbazaar code).

WHAT THIS IS NOT
  * Not a third-party VC product and not an independent third-party review.
  * PyLD is maintained by Digital Bazaar, the same organisation that maintains the JavaScript
    libraries; it is an independent CODE BASE, not an independent ORGANISATION.
  * PyLD 2.0.4 implements URDNA2015, not the renamed RDFC-1.0 (identical on the inputs used
    here; RDFC-1.0 clarifies blank-node edge cases not exercised by these vectors).
  * PyLD has no JSON-LD "safe mode" (it silently drops terms that no context defines), so this script
    implements an equivalent itself: `assert_all_properties_defined` refuses any document with a
    property that does not survive expansion (see vectors tampered-undefined-*). It still does NO JSON
    Schema validation, so a document with an extra property that a context DOES define is refused only
    because its signature then fails (see tampered-defined-unsigned-property).

Offline by construction: every document comes from a pinned local set; unknown URLs are refused.
Synthetic data only. Test-only keys.
"""

import argparse
import copy
import datetime
import gzip
import hashlib
import json
import sys
from pathlib import Path

from nacl.exceptions import BadSignatureError
from nacl.signing import SigningKey, VerifyKey
from pyld import jsonld

B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"
ED25519_PUB_PREFIX = bytes([0xED, 0x01])
CRED_V2 = "https://www.w3.org/ns/credentials/v2"


def b58encode(data: bytes) -> str:
    n = int.from_bytes(data, "big")
    out = ""
    while n:
        n, r = divmod(n, 58)
        out = B58[r] + out
    return "1" * (len(data) - len(data.lstrip(b"\0"))) + out


def b58decode(text: str) -> bytes:
    n = 0
    for ch in text:
        n = n * 58 + B58.index(ch)
    body = n.to_bytes((n.bit_length() + 7) // 8, "big")
    return b"\0" * (len(text) - len(text.lstrip("1"))) + body


def multikey_public(raw: bytes) -> str:
    return "z" + b58encode(ED25519_PUB_PREFIX + raw)


def decode_multikey_public(multibase: str) -> bytes:
    if not multibase.startswith("z"):
        raise ValueError("not base58btc multibase")
    raw = b58decode(multibase[1:])
    if raw[:2] != ED25519_PUB_PREFIX or len(raw) != 34:
        raise ValueError("not an Ed25519 multikey")
    return raw[2:]


def parse_time(value: str) -> datetime.datetime:
    return datetime.datetime.fromisoformat(value.replace("Z", "+00:00"))


class Pinned:
    """Pinned document set; the loader refuses everything else."""

    def __init__(self, documents):
        self.documents = documents

    def loader(self, url, options=None):
        if url not in self.documents:
            raise jsonld.JsonLdError("UNPINNED_DOCUMENT " + url, "loading document failed")
        return {"contextUrl": None, "documentUrl": url, "document": copy.deepcopy(self.documents[url])}


def load_bundle(bundle_path: Path) -> Pinned:
    """bundle.json: {"contexts": {id: file}, "documents": [file, ...]} paths relative to bundle."""
    bundle = json.loads(bundle_path.read_text())
    docs = {}
    for ident, rel in bundle["contexts"].items():
        docs[ident] = json.loads((bundle_path.parent / rel).read_text())
    for rel in bundle["documents"]:
        doc = json.loads((bundle_path.parent / rel).read_text())
        docs[doc["id"]] = doc
    return Pinned(docs)


# Test-only switch (negative control, `verify-portable --negative-control-no-safe-mode`): shows that the
# undefined-property vectors verify when the check is off, i.e. that the check is what refuses them.
SAFE_MODE = True


class UndefinedPropertyError(Exception):
    """A property in the document is not defined by the active (pinned) contexts."""


# VC 2.0 aliases `id` -> @id and `type` -> @type; they are keywords after expansion, not properties.
_KEYWORD_ALIASES = {"id", "type"}


def _count_input_properties(node) -> int:
    if isinstance(node, list):
        return sum(_count_input_properties(item) for item in node)
    if not isinstance(node, dict):
        return 0
    total = 0
    for key, value in node.items():
        if key == "@context":
            continue
        if key.startswith("@") or key in _KEYWORD_ALIASES:
            continue
        total += 1 + _count_input_properties(value)
    return total


def _count_expanded_properties(node) -> int:
    if isinstance(node, list):
        return sum(_count_expanded_properties(item) for item in node)
    if not isinstance(node, dict):
        return 0
    total = 0
    for key, value in node.items():
        if key == "@graph":
            total += _count_expanded_properties(value)
        elif key.startswith("@"):
            continue
        else:
            total += 1 + _count_expanded_properties(value)
    return total


def assert_all_properties_defined(doc, pinned: "Pinned") -> None:
    """Equivalent of JSON-LD *safe mode* for this harness (PyLD 2.0.4 has none).

    JSON-LD expansion silently drops a property whose term no context defines. A dropped property is not
    part of the RDF, so it is not part of the signed bytes: an attacker can add one after signing and the
    proof still verifies. Safe mode turns that into an error. Here every property in the INPUT (anywhere in
    the tree, excluding @context and the id/type aliases) must survive expansion; any shortfall means a term
    was dropped, and the document is refused. Raises UndefinedPropertyError. Offline; uses the pinned loader.
    """
    if not SAFE_MODE:
        return
    expanded = jsonld.expand(doc, {"documentLoader": pinned.loader})
    if _count_input_properties(doc) != _count_expanded_properties(expanded):
        raise UndefinedPropertyError("a property is not defined by the pinned contexts")


def canonical(doc, pinned: Pinned) -> bytes:
    assert_all_properties_defined(doc, pinned)
    return jsonld.normalize(
        doc,
        {
            "algorithm": "URDNA2015",
            "format": "application/n-quads",
            "documentLoader": pinned.loader,
        },
    ).encode("utf-8")


def hash_data(document, proof, pinned: Pinned) -> bytes:
    """eddsa-rdfc-2022 hashing: SHA-256(canonical proof config) || SHA-256(canonical document)."""
    unsecured = {k: v for k, v in document.items() if k != "proof"}
    config = {k: v for k, v in proof.items() if k != "proofValue"}
    config["@context"] = document["@context"]
    return hashlib.sha256(canonical(config, pinned)).digest() + hashlib.sha256(
        canonical(unsecured, pinned)
    ).digest()


def verify_proof(document, pinned: Pinned):
    """Returns (valid, reason, verification_method_document_or_None)."""
    proof = document.get("proof")
    if not isinstance(proof, dict):
        return False, "PROOF_MISSING", None
    if (
        proof.get("type") != "DataIntegrityProof"
        or proof.get("cryptosuite") != "eddsa-rdfc-2022"
        or proof.get("proofPurpose") != "assertionMethod"
    ):
        return False, "PROOF_UNSUPPORTED", None
    method = pinned.documents.get(proof.get("verificationMethod"))
    if not method or method.get("type") != "Multikey":
        return False, "VERIFICATION_METHOD_UNAVAILABLE", None
    value = proof.get("proofValue", "")
    try:
        signature = b58decode(value[1:]) if value.startswith("z") else b""
        public = decode_multikey_public(method["publicKeyMultibase"])
        digest = hash_data(document, proof, pinned)
        VerifyKey(public).verify(digest, signature)
    except BadSignatureError:
        return False, "PROOF_INVALID", method
    except Exception as error:  # noqa: BLE001 - any failure is "not verified", never "valid"
        return False, "PROOF_ERROR:" + type(error).__name__, method
    return True, "OK", method


def authorization(document, method, pinned: Pinned, history=None):
    """Controller-document listing (and, if given, active in the key history)."""
    issuer = document["issuer"]
    controller = pinned.documents.get(issuer)
    if not controller or controller.get("id") != issuer:
        return "unknown", "CONTROLLER_UNAVAILABLE"
    listed = [
        (m if isinstance(m, str) else m.get("id")) for m in controller.get("assertionMethod", [])
    ]
    if method["id"] not in listed or method.get("controller") != issuer:
        return "invalid", "KEY_NOT_AUTHORIZED"
    if history is not None:
        record = next((k for k in history["keys"] if k["key"]["id"] == method["id"]), None)
        if not record or record["state"] != "active":
            return "invalid", "KEY_NOT_ACTIVE"
    return "valid", None


def status_of(document, status_doc, pinned: Pinned, now, max_age_ms, memory, history=None):
    """Returns (status, reason). 'unknown' is never 'active'."""
    entry = document.get("credentialStatus") or {}
    if entry.get("type") != "BitstringStatusListEntry" or entry.get("statusPurpose") != "revocation":
        return "unknown", "ENTRY_INVALID"
    if status_doc.get("id") != entry.get("statusListCredential") or status_doc.get("issuer") != document["issuer"]:
        return "unknown", "LIST_UNAVAILABLE_OR_MISMATCHED"
    valid_from = parse_time(status_doc["validFrom"])
    valid_until = parse_time(status_doc["validUntil"])
    age_ms = (now - valid_from).total_seconds() * 1000
    if not (valid_from <= now < valid_until) or age_ms > max_age_ms:
        return "unknown", "STATUS_STALE"
    ok, reason, method = verify_proof(status_doc, pinned)
    if not ok:
        return "unknown", "STATUS_PROOF_INVALID"
    verdict, _ = authorization(status_doc, method, pinned, history)
    if verdict != "valid":
        return "unknown", "STATUS_KEY_NOT_ACTIVE" if history is not None else "STATUS_PROOF_INVALID"
    encoded = status_doc["credentialSubject"]["encodedList"]
    if not encoded.startswith("u"):
        return "unknown", "ENCODING_INVALID"
    padded = encoded[1:] + "=" * (-len(encoded[1:]) % 4)
    import base64

    bits = gzip.decompress(base64.urlsafe_b64decode(padded))
    index = int(entry["statusListIndex"])
    if len(bits) < 16384 or index >= len(bits) * 8:
        return "unknown", "INDEX_OR_SIZE_INVALID"
    if memory is not None:
        key = entry["statusListCredential"]
        digest = hashlib.sha256(json.dumps(status_doc, separators=(",", ":")).encode()).hexdigest()
        prior = memory.get(key)
        if prior and (valid_from < prior[0] or (valid_from == prior[0] and digest != prior[1])):
            return "unknown", "STATUS_ROLLBACK"
        memory[key] = (valid_from, digest)
    revoked = bool(bits[index >> 3] & (0x80 >> (index % 8)))
    return ("revoked" if revoked else "active"), None


def verify(document, status_doc, pinned, now, max_age_ms, memory=None, history=None):
    out = {"proofValid": False, "issuerAuthorization": "not_checked", "status": "unknown", "issues": []}
    ok, reason, method = verify_proof(document, pinned)
    if not ok:
        out["issues"].append(reason)
        return out
    out["proofValid"] = True
    out["issuerAuthorization"], why = authorization(document, method, pinned, history)
    if why:
        out["issues"].append(why)
    out["status"], why = status_of(document, status_doc, pinned, now, max_age_ms, memory, history)
    if why:
        out["issues"].append(why)
    return out


def sign(unsecured, seed: bytes, verification_method: str, created: str, pinned: Pinned):
    """Issuer side: attach an eddsa-rdfc-2022 proof."""
    proof = {
        "type": "DataIntegrityProof",
        "created": created,
        "verificationMethod": verification_method,
        "cryptosuite": "eddsa-rdfc-2022",
        "proofPurpose": "assertionMethod",
    }
    digest = hash_data(unsecured, proof, pinned)
    signature = SigningKey(seed).sign(digest).signature
    secured = copy.deepcopy(unsecured)
    secured["proof"] = dict(proof, proofValue="z" + b58encode(signature))
    return secured


def encoded_list(set_bits, length=131072):
    import base64

    raw = bytearray(length // 8)
    for i in set_bits:
        raw[i >> 3] |= 0x80 >> (i % 8)
    # mtime=0 for reproducibility
    packed = gzip.compress(bytes(raw), compresslevel=9, mtime=0)
    return "u" + base64.urlsafe_b64encode(packed).decode().rstrip("=")


# ---- command line -----------------------------------------------------------------------------
def cmd_verify_case(args):
    pinned = load_bundle(Path(args.bundle))
    history = json.loads(Path(args.history).read_text()) if args.history else None
    result = verify(
        json.loads(Path(args.credential).read_text()),
        json.loads(Path(args.status).read_text()),
        pinned,
        parse_time(args.now),
        args.max_age_ms,
        None,
        history,
    )
    print(json.dumps(result))


def cmd_verify_portable(args):
    """Run every portable vector (profile 'current') and every sequence; print JSON outcomes."""
    base = Path(args.portable)
    manifest = json.loads((base / "manifest.json").read_text())
    docs = {i: json.loads((base / c["file"]).read_text()) for i, c in manifest["contexts"].items()}
    controller = json.loads((base / manifest["publicMaterial"]["controller"]).read_text())
    docs[controller["id"]] = controller
    for rel in manifest["publicMaterial"]["publicKeys"]:
        key = json.loads((base / rel).read_text())
        docs[key["id"]] = key
    pinned = Pinned(docs)
    history = json.loads((base / manifest["publicMaterial"]["keyHistory"]).read_text())
    now = parse_time(manifest["now"])
    max_age = manifest["statusPolicy"]["maxAgeMs"]

    def run(cred, lst, memory):
        return verify(
            json.loads((base / cred).read_text()),
            json.loads((base / lst).read_text()),
            pinned,
            now,
            max_age,
            memory,
            history,
        )

    out = {"vectors": {}, "sequences": {}}
    for v in manifest["vectors"]:
        out["vectors"][v["id"]] = run(v["credential"], v["statusList"], None)
    for s in manifest["sequences"]:
        memory = {}
        out["sequences"][s["id"]] = [run(st["credential"], st["statusList"], memory) for st in s["steps"]]
    print(json.dumps(out))


def cmd_issue_demo(args):
    """Independent ISSUER: create credentials + signed status lists under a fixed TEST ONLY key."""
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    contexts = json.loads(Path(args.contexts).read_text())  # {id: file} from the portable manifest
    base = Path(args.contexts).parent
    docs = {i: json.loads((base / f).read_text()) for i, f in contexts.items()}
    issuer = "https://py-issuer.example.org/issuer"
    status_url = "https://py-issuer.example.org/status/1"
    seed = hashlib.sha256(b"tiwizi-interop/python-independent-issuer/seed/v1").digest()
    public = SigningKey(seed).verify_key.encode()
    mb = multikey_public(public)
    vm = f"{issuer}#{mb}"
    key_doc = {
        "@context": "https://w3id.org/security/multikey/v1",
        "id": vm,
        "type": "Multikey",
        "controller": issuer,
        "publicKeyMultibase": mb,
    }
    controller = {
        "@context": ["https://www.w3.org/ns/did/v1", "https://w3id.org/security/multikey/v1"],
        "id": issuer,
        "assertionMethod": [key_doc],
    }
    docs[issuer] = controller
    docs[vm] = key_doc
    pinned = Pinned(docs)

    def cred(label, index):
        return {
            "@context": [CRED_V2, "urn:volunteer-protocol:v0.1:context"],
            "id": "urn:uuid:" + hashlib.sha256(("py/cred/" + label).encode()).hexdigest()[:8] + "-0000-4000-8000-" + hashlib.sha256(("py/cred/" + label).encode()).hexdigest()[8:20],
            "type": ["VerifiableCredential", "VolunteerContributionCredential"],
            "issuer": issuer,
            "validFrom": "2026-01-01T00:00:00Z",
            "credentialSubject": {
                "id": "urn:uuid:00000000-0000-4000-8000-" + hashlib.sha256(("py/subj/" + label).encode()).hexdigest()[:12],
                "contribution": {
                    "activityId": "urn:uuid:00000000-0000-4000-8000-" + hashlib.sha256(("py/act/" + label).encode()).hexdigest()[:12],
                    "start": "2025-12-20T09:00:00Z",
                    "end": "2025-12-20T12:00:00Z",
                    "approvedMinutes": 150,
                    "role": "Synthetic independent-issuer sample",
                    "approvalMethod": "manual_review",
                },
            },
            "credentialStatus": {
                "id": f"{status_url}#{index}",
                "type": "BitstringStatusListEntry",
                "statusPurpose": "revocation",
                "statusListIndex": str(index),
                "statusListCredential": status_url,
            },
        }

    def status_list(bits, valid_from):
        return {
            "@context": [CRED_V2],
            "id": status_url,
            "type": ["VerifiableCredential", "BitstringStatusListCredential"],
            "issuer": issuer,
            "validFrom": valid_from,
            "validUntil": "2099-12-31T23:59:59Z",
            "credentialSubject": {
                "id": status_url + "#list",
                "type": "BitstringStatusList",
                "statusPurpose": "revocation",
                "encodedList": encoded_list(bits),
            },
        }

    created = "2026-01-02T10:00:00Z"
    files = {
        "credential-active.json": sign(cred("active", 1), seed, vm, created, pinned),
        "credential-revoked.json": sign(cred("revoked", 2), seed, vm, created, pinned),
        "status-list.json": sign(status_list([2], "2026-01-15T11:40:00Z"), seed, vm, created, pinned),
        "controller.json": controller,
        "verification-method.json": key_doc,
    }
    tam = copy.deepcopy(files["credential-active.json"])
    tam["credentialSubject"]["contribution"]["approvedMinutes"] = 120
    files["credential-tampered.json"] = tam
    for name, doc in files.items():
        (out / name).write_text(json.dumps(doc, indent=2) + "\n")
    print(json.dumps({"issuer": issuer, "verificationMethod": vm, "files": sorted(files)}))


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = parser.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("verify-case")
    p.add_argument("--bundle", required=True)
    p.add_argument("--credential", required=True)
    p.add_argument("--status", required=True)
    p.add_argument("--now", required=True)
    p.add_argument("--max-age-ms", type=int, default=3_600_000)
    p.add_argument("--history")
    p.set_defaults(fn=cmd_verify_case)
    p = sub.add_parser("verify-portable")
    p.add_argument("--portable", required=True)
    p.add_argument("--negative-control-no-safe-mode", action="store_true")
    p.set_defaults(fn=cmd_verify_portable)
    p = sub.add_parser("issue-demo")
    p.add_argument("--out", required=True)
    p.add_argument("--contexts", required=True, help="JSON file mapping context id -> file (relative)")
    p.set_defaults(fn=cmd_issue_demo)
    args = parser.parse_args()
    if getattr(args, "negative_control_no_safe_mode", False):
        global SAFE_MODE
        SAFE_MODE = False
    args.fn(args)


if __name__ == "__main__":
    sys.exit(main())
