import { TRUSTED_ROOT } from "./_sigstore_trusted_root.mjs";
import { TRUSTED_PREBUILT_WORKFLOWS } from "./_prebuilt_releases.mjs";

const GITHUB_OIDC_ISSUER = "https://token.actions.githubusercontent.com";
const OID_SIG_ECDSA_SHA256 = "1.2.840.10045.4.3.2";
const OID_SIG_ECDSA_SHA384 = "1.2.840.10045.4.3.3";
const OID_SIG_RSA_SHA256 = "1.2.840.113549.1.1.11";
const OID_SIG_RSA_SHA384 = "1.2.840.113549.1.1.12";
const OID_SIG_ED25519 = "1.3.101.112";
const OID_EC_PUBLIC_KEY = "1.2.840.10045.2.1";
const OID_P256 = "1.2.840.10045.3.1.7";
const OID_P384 = "1.3.132.0.34";
const OID_EXT_KEY_USAGE = "2.5.29.15";
const OID_EXT_SAN = "2.5.29.17";
const OID_EXT_BASIC_CONSTRAINTS = "2.5.29.19";
const OID_EXT_EKU = "2.5.29.37";
const OID_EKU_CODE_SIGNING = "1.3.6.1.5.5.7.3.3";
const OID_EKU_TIMESTAMPING = "1.3.6.1.5.5.7.3.8";
const OID_FULCIO_ISSUER_V1 = "1.3.6.1.4.1.57264.1.1";
const OID_FULCIO_ISSUER_V2 = "1.3.6.1.4.1.57264.1.8";
const OID_FULCIO_BUILD_SIGNER_URI = "1.3.6.1.4.1.57264.1.9";
const OID_FULCIO_BUILD_SIGNER_DIGEST = "1.3.6.1.4.1.57264.1.10";
const OID_FULCIO_SOURCE_REPO_URI = "1.3.6.1.4.1.57264.1.12";
const OID_FULCIO_SOURCE_REPO_DIGEST = "1.3.6.1.4.1.57264.1.13";
const OID_SHA256 = "2.16.840.1.101.3.4.2.1";
const OID_MESSAGE_DIGEST = "1.2.840.113549.1.9.4";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function base64ToBytes(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function bytesToHex(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i += 1) out += bytes[i].toString(16).padStart(2, "0");
  return out;
}

function hexToBytes(hex) {
  if (typeof hex !== "string" || hex.length % 2 !== 0 || !/^[a-f0-9]*$/i.test(hex)) {
    throw new Error("Invalid hex string.");
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function equalBytes(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a[i] ^ b[i];
  return diff === 0;
}

function concatBytes(...parts) {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

async function sha256(bytes) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
}

function parseDer(bytes, offset = 0, limit = bytes.length) {
  if (offset >= limit) throw new Error("Unexpected end of DER data.");
  const start = offset;
  const tag = bytes[offset++];
  if ((tag & 0x1f) === 0x1f) throw new Error("High-tag DER forms are not supported.");
  if (offset >= limit) throw new Error("Truncated DER length.");
  let length = bytes[offset++];
  if (length & 0x80) {
    const octets = length & 0x7f;
    if (octets === 0 || octets > 4 || offset + octets > limit) throw new Error("Invalid DER length.");
    length = 0;
    for (let i = 0; i < octets; i += 1) length = (length << 8) | bytes[offset++];
  }
  const contentStart = offset;
  const end = contentStart + length;
  if (end > limit) throw new Error("DER element exceeds bounds.");
  const node = {
    tag,
    start,
    contentStart,
    end,
    bytes: bytes.subarray(start, end),
    content: bytes.subarray(contentStart, end),
    children: null,
  };
  if (tag & 0x20) {
    node.children = [];
    let cursor = contentStart;
    while (cursor < end) {
      const child = parseDer(bytes, cursor, end);
      node.children.push(child);
      cursor = child.end;
    }
  }
  return node;
}

function oidToString(bytes) {
  if (!bytes.length) throw new Error("Empty OID.");
  const parts = [Math.floor(bytes[0] / 40), bytes[0] % 40];
  let value = 0;
  for (let i = 1; i < bytes.length; i += 1) {
    value = (value << 7) | (bytes[i] & 0x7f);
    if ((bytes[i] & 0x80) === 0) {
      parts.push(value);
      value = 0;
    }
  }
  return parts.join(".");
}

function parseAsn1Time(node) {
  const raw = decoder.decode(node.content);
  if (node.tag === 0x17) {
    const m = /^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/.exec(raw);
    if (!m) throw new Error("Invalid UTCTime.");
    const yy = Number(m[1]);
    const year = yy >= 50 ? 1900 + yy : 2000 + yy;
    return Date.UTC(year, Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6]));
  }
  if (node.tag === 0x18) {
    const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(?:\.\d+)?Z$/.exec(raw);
    if (!m) throw new Error("Invalid GeneralizedTime.");
    return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6]));
  }
  throw new Error("Unsupported ASN.1 time tag.");
}

function parseFulcioString(bytes) {
  if (!bytes.length) return "";
  if (bytes[0] === 0x0c || bytes[0] === 0x16 || bytes[0] === 0x13) {
    try {
      const inner = parseDer(bytes);
      if (inner.end === bytes.length) return decoder.decode(inner.content);
    } catch {
      // Fall through to raw UTF-8 decoding for v1 extensions.
    }
  }
  return decoder.decode(bytes);
}

function parseBitString(node) {
  if (node.tag !== 0x03 || node.content.length < 1) throw new Error("Invalid BIT STRING.");
  return { unusedBits: node.content[0], bytes: node.content.subarray(1) };
}

function parseKeyUsageBits(bytes) {
  const b0 = bytes[0] ?? 0;
  return {
    digitalSignature: Boolean(b0 & 0x80),
    keyCertSign: Boolean(b0 & 0x04),
  };
}

function parseX509(derBytes) {
  const root = parseDer(derBytes);
  if (root.tag !== 0x30 || !root.children || root.children.length !== 3) {
    throw new Error("Invalid X.509 certificate.");
  }
  const [tbsNode, sigAlgNode, sigValNode] = root.children;
  const tbs = tbsNode.children;
  if (!tbs || tbs.length < 6) throw new Error("Invalid tbsCertificate.");
  let idx = tbs[0].tag === 0xa0 ? 1 : 0;
  const serialBytes = tbs[idx++].content;
  idx += 1; // signature algorithm inside tbs
  const issuerDer = tbs[idx++].bytes;
  const validityNode = tbs[idx++];
  const notBefore = parseAsn1Time(validityNode.children[0]);
  const notAfter = parseAsn1Time(validityNode.children[1]);
  const subjectDer = tbs[idx++].bytes;
  const spkiNode = tbs[idx++];
  const spkiAlgSeq = spkiNode.children[0].children;
  const spkiAlgOid = oidToString(spkiAlgSeq[0].content);
  const spkiParamOid = spkiAlgSeq[1]?.tag === 0x06 ? oidToString(spkiAlgSeq[1].content) : null;

  let isCa = false;
  let keyUsage = null;
  const eku = [];
  const sanUris = [];
  const fulcio = {};

  for (; idx < tbs.length; idx += 1) {
    if (tbs[idx].tag !== 0xa3) continue;
    const extList = tbs[idx].children[0].children || [];
    for (const ext of extList) {
      const children = ext.children || [];
      const extOid = oidToString(children[0].content);
      const valNode = children[children.length - 1];
      if (valNode.tag !== 0x04) continue;
      if (extOid === OID_EXT_BASIC_CONSTRAINTS) {
        const bc = parseDer(valNode.content);
        isCa = Boolean(bc.children?.[0]?.tag === 0x01 && bc.children[0].content[0] !== 0);
      } else if (extOid === OID_EXT_KEY_USAGE) {
        keyUsage = parseKeyUsageBits(parseBitString(parseDer(valNode.content)).bytes);
      } else if (extOid === OID_EXT_EKU) {
        const seq = parseDer(valNode.content);
        for (const item of seq.children || []) {
          if (item.tag === 0x06) eku.push(oidToString(item.content));
        }
      } else if (extOid === OID_EXT_SAN) {
        const seq = parseDer(valNode.content);
        for (const item of seq.children || []) {
          if (item.tag === 0x86) sanUris.push(decoder.decode(item.content));
        }
      } else if (extOid === OID_FULCIO_ISSUER_V1 || extOid === OID_FULCIO_ISSUER_V2) {
        fulcio.issuer = parseFulcioString(valNode.content);
      } else if (extOid === OID_FULCIO_BUILD_SIGNER_URI) {
        fulcio.buildSignerUri = parseFulcioString(valNode.content);
      } else if (extOid === OID_FULCIO_BUILD_SIGNER_DIGEST) {
        fulcio.buildSignerDigest = parseFulcioString(valNode.content);
      } else if (extOid === OID_FULCIO_SOURCE_REPO_URI) {
        fulcio.sourceRepositoryUri = parseFulcioString(valNode.content);
      } else if (extOid === OID_FULCIO_SOURCE_REPO_DIGEST) {
        fulcio.sourceRepositoryDigest = parseFulcioString(valNode.content);
      }
    }
  }

  return {
    derBytes,
    tbsBytes: tbsNode.bytes,
    sigAlgOid: oidToString(sigAlgNode.children[0].content),
    sigBytes: parseBitString(sigValNode).bytes,
    serialHex: bytesToHex(serialBytes),
    issuerDer,
    subjectDer,
    notBefore,
    notAfter,
    spkiBytes: spkiNode.bytes,
    spkiAlgOid,
    spkiParamOid,
    isCa,
    keyUsage,
    eku,
    sanUris,
    fulcio,
  };
}

function ecdsaDerToP1363(derSig, coordBytes) {
  const seq = parseDer(derSig);
  if (seq.tag !== 0x30 || !seq.children || seq.children.length !== 2) {
    throw new Error("Invalid DER ECDSA signature.");
  }
  const out = new Uint8Array(coordBytes * 2);
  for (let i = 0; i < 2; i += 1) {
    let val = seq.children[i].content;
    if (val.length > coordBytes) {
      if (val[0] === 0x00 && val.length === coordBytes + 1) val = val.subarray(1);
      else throw new Error("ECDSA integer exceeds curve size.");
    }
    out.set(val, i * coordBytes + (coordBytes - val.length));
  }
  return out;
}

async function verifySignatureWithSpki(spkiBytes, sigAlgOid, sigBytes, messageBytes) {
  let importAlg;
  let verifyAlg;
  let rawSig = sigBytes;
  if (sigAlgOid === OID_SIG_ECDSA_SHA256) {
    importAlg = { name: "ECDSA", namedCurve: "P-256" };
    verifyAlg = { name: "ECDSA", hash: "SHA-256" };
    rawSig = ecdsaDerToP1363(sigBytes, 32);
  } else if (sigAlgOid === OID_SIG_ECDSA_SHA384) {
    importAlg = { name: "ECDSA", namedCurve: "P-384" };
    verifyAlg = { name: "ECDSA", hash: "SHA-384" };
    rawSig = ecdsaDerToP1363(sigBytes, 48);
  } else if (sigAlgOid === OID_SIG_RSA_SHA256) {
    importAlg = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
    verifyAlg = { name: "RSASSA-PKCS1-v1_5" };
  } else if (sigAlgOid === OID_SIG_RSA_SHA384) {
    importAlg = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-384" };
    verifyAlg = { name: "RSASSA-PKCS1-v1_5" };
  } else if (sigAlgOid === OID_SIG_ED25519) {
    importAlg = { name: "Ed25519" };
    verifyAlg = { name: "Ed25519" };
  } else {
    throw new Error(`Unsupported signature algorithm OID: ${sigAlgOid}`);
  }
  const key = await crypto.subtle.importKey("spki", spkiBytes, importAlg, false, ["verify"]);
  return crypto.subtle.verify(verifyAlg, key, rawSig, messageBytes);
}

function defaultSigAlgForCert(cert) {
  if (cert.spkiAlgOid === OID_EC_PUBLIC_KEY) {
    if (cert.spkiParamOid === OID_P256) return OID_SIG_ECDSA_SHA256;
    if (cert.spkiParamOid === OID_P384) return OID_SIG_ECDSA_SHA384;
  }
  if (cert.spkiAlgOid === OID_SIG_ED25519) return OID_SIG_ED25519;
  if (cert.spkiAlgOid === "1.2.840.113549.1.1.1") return OID_SIG_RSA_SHA256;
  throw new Error(`Unsupported certificate public key OID: ${cert.spkiAlgOid}`);
}

function isWithinValidFor(validFor, atMs) {
  if (!validFor) return true;
  if (validFor.start && atMs < Date.parse(validFor.start)) return false;
  if (validFor.end && atMs > Date.parse(validFor.end)) return false;
  return true;
}

async function verifyCertificateChain(leafCert, extraCerts, authorities, atMs, requiredEku) {
  if (leafCert.isCa) throw new Error("Leaf certificate cannot be a CA.");
  if (leafCert.keyUsage && !leafCert.keyUsage.digitalSignature) throw new Error("Leaf missing digitalSignature keyUsage.");
  if (requiredEku && !leafCert.eku.includes(requiredEku)) throw new Error("Leaf missing required EKU.");

  for (const authority of authorities) {
    if (!isWithinValidFor(authority.validFor, atMs)) continue;
    const pinnedCerts = authority.certs.map(b64 => parseX509(base64ToBytes(b64)));
    const pool = [...extraCerts, ...pinnedCerts];
    const pinnedRoot = pinnedCerts[pinnedCerts.length - 1];

    const chain = [leafCert];
    let current = leafCert;
    let reachedRoot = false;
    for (let depth = 0; depth < 6; depth += 1) {
      if (atMs < current.notBefore || atMs > current.notAfter) break;
      if (equalBytes(current.derBytes, pinnedRoot.derBytes)) {
        reachedRoot = true;
        break;
      }
      const parent = pool.find(candidate =>
        candidate !== current &&
        candidate.isCa &&
        (!candidate.keyUsage || candidate.keyUsage.keyCertSign) &&
        equalBytes(candidate.subjectDer, current.issuerDer) &&
        atMs >= candidate.notBefore &&
        atMs <= candidate.notAfter,
      );
      if (!parent) break;
      const sigOk = await verifySignatureWithSpki(parent.spkiBytes, current.sigAlgOid, current.sigBytes, current.tbsBytes);
      if (!sigOk) break;
      chain.push(parent);
      current = parent;
    }
    if (reachedRoot && chain.length >= 2) {
      // Self-signed root signature sanity check.
      const rootOk = await verifySignatureWithSpki(pinnedRoot.spkiBytes, pinnedRoot.sigAlgOid, pinnedRoot.sigBytes, pinnedRoot.tbsBytes);
      if (rootOk) return authority;
    }
  }
  throw new Error("Certificate chain did not verify against any trusted root.");
}

async function verifyTlogKeySignature(tlog, sigBytes, messageBytes) {
  const spkiBytes = base64ToBytes(tlog.rawBytes);
  if (tlog.keyDetails === "PKIX_ECDSA_P256_SHA_256") {
    return verifySignatureWithSpki(spkiBytes, OID_SIG_ECDSA_SHA256, sigBytes, messageBytes);
  }
  if (tlog.keyDetails === "PKIX_ED25519") {
    return verifySignatureWithSpki(spkiBytes, OID_SIG_ED25519, sigBytes, messageBytes);
  }
  throw new Error(`Unsupported Rekor keyDetails: ${tlog.keyDetails}`);
}

async function verifyRekorInclusionProof(proof, leafBytes, tlog) {
  const logIndex = Number(proof.logIndex);
  const treeSize = Number(proof.treeSize);
  if (!Number.isSafeInteger(logIndex) || !Number.isSafeInteger(treeSize) || logIndex < 0 || logIndex >= treeSize) {
    throw new Error("Invalid Rekor inclusion proof bounds.");
  }
  const rootHash = base64ToBytes(proof.rootHash);
  const hashes = (proof.hashes || []).map(base64ToBytes);

  // RFC 6962 inclusion proof verification.
  let fn = logIndex;
  let sn = treeSize - 1;
  let r = await sha256(concatBytes(new Uint8Array([0x00]), leafBytes));
  for (const h of hashes) {
    if (sn === 0) throw new Error("Invalid Rekor Merkle proof length.");
    if ((fn & 1) === 1 || fn === sn) {
      r = await sha256(concatBytes(new Uint8Array([0x01]), h, r));
      while (fn !== 0 && (fn & 1) === 0) {
        fn >>= 1;
        sn >>= 1;
      }
    } else {
      r = await sha256(concatBytes(new Uint8Array([0x01]), r, h));
    }
    fn >>= 1;
    sn >>= 1;
  }
  if (sn !== 0 || !equalBytes(r, rootHash)) throw new Error("Rekor Merkle inclusion proof mismatch.");

  const envelope = proof.checkpoint?.envelope;
  if (typeof envelope !== "string") throw new Error("Missing Rekor checkpoint envelope.");
  const sep = envelope.indexOf("\n\n");
  if (sep < 1) throw new Error("Invalid Rekor checkpoint envelope.");
  const noteBody = envelope.slice(0, sep + 1);
  const headerLines = envelope.slice(0, sep).split("\n");
  if (headerLines.length < 3) throw new Error("Malformed Rekor checkpoint header.");
  if (Number(headerLines[1]) !== treeSize) throw new Error("Rekor checkpoint treeSize mismatch.");
  if (!equalBytes(base64ToBytes(headerLines[2]), rootHash)) throw new Error("Rekor checkpoint rootHash mismatch.");

  const logIdBytes = base64ToBytes(tlog.logId);
  const sigLines = envelope.slice(sep + 2).trim().split("\n");
  for (const line of sigLines) {
    if (!line.startsWith("— ")) continue;
    const parts = line.slice(2).trim().split(" ");
    if (parts.length !== 2) continue;
    const raw = base64ToBytes(parts[1]);
    if (raw.length <= 4) continue;
    if (!equalBytes(raw.subarray(0, 4), logIdBytes.subarray(0, 4))) continue;
    const ok = await verifyTlogKeySignature(tlog, raw.subarray(4), encoder.encode(noteBody));
    if (ok) return true;
  }
  throw new Error("Rekor checkpoint signature verification failed.");
}

async function verifyTlogEntries(tlogEntries, payloadBytes, dsseSigBytes, tlogs) {
  if (!Array.isArray(tlogEntries) || tlogEntries.length === 0) return null;
  const payloadHashHex = bytesToHex(await sha256(payloadBytes));

  for (const entry of tlogEntries) {
    const entryLogId = entry.logId?.keyId;
    const tlog = tlogs.find(item => item.logId === entryLogId);
    if (!tlog) continue;
    const integratedSec = Number(entry.integratedTime);
    if (!Number.isSafeInteger(integratedSec) || integratedSec <= 0) continue;
    const integratedMs = integratedSec * 1000;
    if (!isWithinValidFor(tlog.validFor, integratedMs)) continue;

    const rawBodyBytes = base64ToBytes(entry.canonicalizedBody);
    const body = JSON.parse(decoder.decode(rawBodyBytes));
    const sigMatch =
      (body.kind === "dsse" &&
        body.spec?.payloadHash?.value === payloadHashHex &&
        body.spec?.signatures?.some(s => equalBytes(base64ToBytes(s.signature), dsseSigBytes))) ||
      (body.kind === "intoto" &&
        body.spec?.content?.payloadHash?.value === payloadHashHex &&
        body.spec?.content?.envelope?.signatures?.some(s => equalBytes(base64ToBytes(s.sig), dsseSigBytes)));
    if (!sigMatch) continue;

    let verified = false;
    if (entry.inclusionPromise?.signedEntryTimestamp) {
      const canonical = JSON.stringify({
        body: entry.canonicalizedBody,
        integratedTime: integratedSec,
        logID: bytesToHex(base64ToBytes(tlog.logId)),
        logIndex: Number(entry.logIndex),
      });
      verified = await verifyTlogKeySignature(
        tlog,
        base64ToBytes(entry.inclusionPromise.signedEntryTimestamp),
        encoder.encode(canonical),
      );
    }
    if (!verified && entry.inclusionProof) {
      verified = await verifyRekorInclusionProof(entry.inclusionProof, rawBodyBytes, tlog);
    }
    if (verified) return integratedMs;
  }
  throw new Error("No valid Rekor transparency log entry found.");
}

async function digestByOid(oid, bytes) {
  if (oid === OID_SHA256) return sha256(bytes);
  if (oid === "2.16.840.1.101.3.4.2.2") return new Uint8Array(await crypto.subtle.digest("SHA-384", bytes));
  throw new Error(`Unsupported digest OID: ${oid}`);
}

function resolveCmsSigAlgOid(sigAlgOid, digestAlgOid) {
  if (sigAlgOid === OID_EC_PUBLIC_KEY) {
    if (digestAlgOid === OID_SHA256) return OID_SIG_ECDSA_SHA256;
    if (digestAlgOid === "2.16.840.1.101.3.4.2.2") return OID_SIG_ECDSA_SHA384;
  }
  if (sigAlgOid === "1.2.840.113549.1.1.1") {
    if (digestAlgOid === OID_SHA256) return OID_SIG_RSA_SHA256;
    if (digestAlgOid === "2.16.840.1.101.3.4.2.2") return OID_SIG_RSA_SHA384;
  }
  return sigAlgOid;
}

async function verifyRfc3161Timestamps(timestamps, dsseSigBytes, timestampAuthorities) {
  if (!Array.isArray(timestamps) || timestamps.length === 0) return null;
  const expectedImprint = await sha256(dsseSigBytes);

  for (const ts of timestamps) {
    const outer = parseDer(base64ToBytes(ts.signedTimestamp));
    const ci = outer.children?.[1]?.tag === 0x30 ? outer.children[1] : outer;
    const sd = ci.children[1].children[0]; // SignedData
    const sdChildren = sd.children;
    const encap = sdChildren[2]; // EncapsulatedContentInfo
    const tstBytes = encap.children[1].children[0].content;
    const tst = parseDer(tstBytes);
    const messageImprint = tst.children[2];
    const hashAlgOid = oidToString(messageImprint.children[0].children[0].content);
    const hashedMessage = messageImprint.children[1].content;
    if (hashAlgOid !== OID_SHA256 || !equalBytes(hashedMessage, expectedImprint)) continue;
    const genTime = parseAsn1Time(tst.children[4]);

    let certs = [];
    let signerInfosNode = sdChildren[sdChildren.length - 1];
    for (const child of sdChildren) {
      if (child.tag === 0xa0) certs = (child.children || []).map(c => parseX509(c.bytes));
      if (child.tag === 0x31) signerInfosNode = child;
    }
    const pinnedTsaCerts = timestampAuthorities.flatMap(a =>
      a.certs.map(b64 => parseX509(base64ToBytes(b64))),
    );
    const allCerts = [...certs, ...pinnedTsaCerts];
    const signerInfo = signerInfosNode.children[0];
    const sid = signerInfo.children[1];
    const issuerDer = sid.children[0].bytes;
    const serialHex = bytesToHex(sid.children[1].content);
    const tsaCert = allCerts.find(c => equalBytes(c.issuerDer, issuerDer) && c.serialHex === serialHex);
    if (!tsaCert) continue;

    await verifyCertificateChain(tsaCert, certs, timestampAuthorities, genTime, OID_EKU_TIMESTAMPING);

    const digestAlgOid = oidToString(signerInfo.children[2].children[0].content);
    const signedAttrsNode = signerInfo.children.find(c => c.tag === 0xa0);
    const sigAlgOid = resolveCmsSigAlgOid(
      oidToString(signerInfo.children[signerInfo.children.length - 2].children[0].content),
      digestAlgOid,
    );
    const sigBytes = signerInfo.children[signerInfo.children.length - 1].content;
    if (!signedAttrsNode) continue;

    const tstDigest = await digestByOid(digestAlgOid, tstBytes);
    let digestAttrOk = false;
    for (const attr of signedAttrsNode.children || []) {
      if (oidToString(attr.children[0].content) === OID_MESSAGE_DIGEST) {
        digestAttrOk = equalBytes(attr.children[1].children[0].content, tstDigest);
      }
    }
    if (!digestAttrOk) continue;

    const setBytes = new Uint8Array(signedAttrsNode.bytes);
    setBytes[0] = 0x31;
    const ok = await verifySignatureWithSpki(tsaCert.spkiBytes, sigAlgOid, sigBytes, setBytes);
    if (ok) return genTime;
  }
  throw new Error("RFC3161 timestamp verification failed.");
}

function buildDssePae(payloadType, payloadBytes) {
  const prefix = encoder.encode(`DSSEv1 ${payloadType.length} ${payloadType} ${payloadBytes.length} `);
  return concatBytes(prefix, payloadBytes);
}

function matchesTrustedWorkflowSigner(buildSignerUri, buildSignerDigest, toolingRepository, playgroundCommit) {
  if (typeof buildSignerUri !== "string") return false;
  const lower = buildSignerUri.toLowerCase();
  const prefix = `https://github.com/${toolingRepository.toLowerCase()}/.github/workflows/`;
  if (!lower.startsWith(prefix)) return false;
  const rest = lower.slice(prefix.length);
  const atIndex = rest.indexOf("@");
  if (atIndex <= 0) return false;
  const file = rest.slice(0, atIndex);
  const ref = rest.slice(atIndex + 1);
  if (!TRUSTED_PREBUILT_WORKFLOWS.includes(file)) return false;
  if (playgroundCommit) {
    const commitLower = playgroundCommit.toLowerCase();
    return ref === commitLower || buildSignerDigest?.toLowerCase() === commitLower;
  }
  return ref.length > 0;
}

export async function verifyAttestationBundle(bundleInput, expected, trustedRoot = TRUSTED_ROOT) {
  const bundle = typeof bundleInput === "string" ? JSON.parse(bundleInput) : bundleInput;
  if (bundle?.mediaType !== "application/vnd.dev.sigstore.bundle.v0.3+json") {
    throw new Error("Unsupported attestation bundle mediaType.");
  }
  const dsse = bundle.dsseEnvelope;
  if (dsse?.payloadType !== "application/vnd.in-toto+json" || typeof dsse?.payload !== "string" ||
      !Array.isArray(dsse?.signatures) || dsse.signatures.length === 0 || typeof dsse.signatures[0]?.sig !== "string") {
    throw new Error("Invalid attestation DSSE envelope.");
  }

  const certDerB64 =
    bundle.verificationMaterial?.certificate?.rawBytes ||
    bundle.verificationMaterial?.x509CertificateChain?.certificates?.[0]?.rawBytes;
  if (typeof certDerB64 !== "string") throw new Error("Attestation missing signing certificate.");
  const extraCerts = (bundle.verificationMaterial?.x509CertificateChain?.certificates || [])
    .slice(1)
    .map(c => parseX509(base64ToBytes(c.rawBytes)));
  const leafCert = parseX509(base64ToBytes(certDerB64));

  const payloadBytes = base64ToBytes(dsse.payload);
  const dsseSigBytes = base64ToBytes(dsse.signatures[0].sig);

  let verifiedTimeMs = await verifyTlogEntries(
    bundle.verificationMaterial?.tlogEntries,
    payloadBytes,
    dsseSigBytes,
    trustedRoot.tlogs,
  );
  if (verifiedTimeMs === null) {
    verifiedTimeMs = await verifyRfc3161Timestamps(
      bundle.verificationMaterial?.timestampVerificationData?.rfc3161Timestamps,
      dsseSigBytes,
      trustedRoot.timestampAuthorities,
    );
  }
  if (verifiedTimeMs === null) throw new Error("Attestation missing verifiable Rekor or timestamp proof.");

  await verifyCertificateChain(leafCert, extraCerts, trustedRoot.certificateAuthorities, verifiedTimeMs, OID_EKU_CODE_SIGNING);

  const pae = buildDssePae(dsse.payloadType, payloadBytes);
  const dsseOk = await verifySignatureWithSpki(leafCert.spkiBytes, defaultSigAlgForCert(leafCert), dsseSigBytes, pae);
  if (!dsseOk) throw new Error("Attestation DSSE signature verification failed.");

  const { fulcio } = leafCert;
  if (fulcio.issuer !== GITHUB_OIDC_ISSUER) {
    throw new Error("Untrusted attestation OIDC issuer.");
  }
  if (fulcio.sourceRepositoryUri?.toLowerCase() !== `https://github.com/${expected.repository}`.toLowerCase()) {
    throw new Error("Attestation repository mismatch.");
  }
  if (expected.commit && fulcio.sourceRepositoryDigest?.toLowerCase() !== expected.commit.toLowerCase()) {
    throw new Error("Attestation source commit mismatch.");
  }
  if (!matchesTrustedWorkflowSigner(
    fulcio.buildSignerUri,
    fulcio.buildSignerDigest,
    expected.toolingRepository,
    expected.playgroundCommit,
  )) {
    throw new Error("Attestation publishing workflow identity mismatch.");
  }

  const statement = JSON.parse(decoder.decode(payloadBytes));
  if (statement?._type !== "https://in-toto.io/Statement/v1" || !Array.isArray(statement.subject)) {
    throw new Error("Invalid in-toto attestation statement.");
  }
  const expectedSubjects = Array.isArray(expected.subjects) && expected.subjects.length > 0
    ? expected.subjects
    : [{ name: expected.archiveName, sha256: expected.archiveSha256 }];
  for (const req of expectedSubjects) {
    const reqSha = req.sha256.toLowerCase();
    const matched = statement.subject.some(item =>
      item?.digest?.sha256?.toLowerCase() === reqSha &&
      (!req.name || item?.name === req.name),
    );
    if (!matched) throw new Error("Attestation subject digest mismatch.");
  }

  return {
    verifiedAt: new Date(verifiedTimeMs).toISOString(),
    repository: expected.repository,
    commit: fulcio.sourceRepositoryDigest || expected.commit,
    buildSignerUri: fulcio.buildSignerUri,
    archiveSha256: expectedSubjects[0].sha256.toLowerCase(),
  };
}
