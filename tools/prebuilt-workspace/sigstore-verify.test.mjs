import test from "node:test";
import assert from "node:assert/strict";
import { createHash, createSign, generateKeyPairSync, sign as cryptoSign } from "node:crypto";
import { verifyAttestationBundle } from "../../functions/_sigstore_verify.mjs";

function encodeLength(len) {
  if (len < 0x80) return Buffer.from([len]);
  const bytes = [];
  let n = len;
  while (n > 0) {
    bytes.unshift(n & 0xff);
    n >>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function derTlv(tag, content) {
  const buf = Buffer.isBuffer(content) ? content : Buffer.from(content);
  return Buffer.concat([Buffer.from([tag]), encodeLength(buf.length), buf]);
}

const derSeq = (...items) => derTlv(0x30, Buffer.concat(items));
const derSet = (...items) => derTlv(0x31, Buffer.concat(items));
const derInt = num => {
  let b = Buffer.isBuffer(num) ? num : Buffer.from(num.toString(16).padStart(2, "0"), "hex");
  if (b.length === 0) b = Buffer.from([0]);
  if (b[0] & 0x80) b = Buffer.concat([Buffer.from([0x00]), b]);
  return derTlv(0x02, b);
};
const derBitString = buf => derTlv(0x03, Buffer.concat([Buffer.from([0x00]), buf]));
const derOctet = buf => derTlv(0x04, buf);
const derUtf8 = str => derTlv(0x0c, Buffer.from(str, "utf8"));
const derUtcTime = date => {
  const pad = n => String(n).padStart(2, "0");
  const yy = String(date.getUTCFullYear()).slice(-2);
  return derTlv(0x17, Buffer.from(
    `${yy}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`,
  ));
};

function derOid(oid) {
  const parts = oid.split(".").map(Number);
  const out = [parts[0] * 40 + parts[1]];
  for (let i = 2; i < parts.length; i += 1) {
    let v = parts[i];
    const enc = [v & 0x7f];
    v >>= 7;
    while (v > 0) {
      enc.unshift((v & 0x7f) | 0x80);
      v >>= 7;
    }
    out.push(...enc);
  }
  return derTlv(0x06, Buffer.from(out));
}

function derName(cn) {
  return derSeq(derSet(derSeq(derOid("2.5.4.3"), derUtf8(cn))));
}

function signX509({ serial, issuerCn, subjectCn, notBefore, notAfter, subjectSpkiDer, issuerPrivKey, isCa, extensions = [] }) {
  const sigAlg = derSeq(derOid("1.2.840.10045.4.3.2")); // ecdsa-with-SHA256
  const allExts = [
    derSeq(derOid("2.5.29.19"), Buffer.from([0x01, 0x01, 0xff]), derOctet(derSeq(...(isCa ? [Buffer.from([0x01, 0x01, 0xff])] : [])))),
    derSeq(derOid("2.5.29.15"), Buffer.from([0x01, 0x01, 0xff]), derOctet(derTlv(0x03, Buffer.from([isCa ? 5 : 0, isCa ? 0x04 : 0x80])))),
    ...extensions,
  ];
  const tbs = derSeq(
    derTlv(0xa0, derInt(2)), // v3
    derInt(serial),
    sigAlg,
    derName(issuerCn),
    derSeq(derUtcTime(notBefore), derUtcTime(notAfter)),
    derName(subjectCn),
    subjectSpkiDer,
    derTlv(0xa3, derSeq(...allExts)),
  );
  const signer = createSign("SHA256");
  signer.update(tbs);
  const sig = signer.sign(issuerPrivKey);
  return derSeq(tbs, sigAlg, derBitString(sig));
}

function buildFulcioBundleFixture({ useMerkleProof = false } = {}) {
  const rootKp = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const leafKp = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const rekorKp = useMerkleProof
    ? generateKeyPairSync("ed25519")
    : generateKeyPairSync("ec", { namedCurve: "prime256v1" });

  const now = new Date("2026-12-01T12:00:00Z");
  const rootBefore = new Date("2026-01-01T00:00:00Z");
  const rootAfter = new Date("2027-01-01T00:00:00Z");
  const leafBefore = new Date("2026-12-01T11:55:00Z");
  const leafAfter = new Date("2026-12-01T12:05:00Z");

  const rootSpki = rootKp.publicKey.export({ type: "spki", format: "der" });
  const leafSpki = leafKp.publicKey.export({ type: "spki", format: "der" });
  const rekorSpki = rekorKp.publicKey.export({ type: "spki", format: "der" });

  const rootDer = signX509({
    serial: 1, issuerCn: "Test Fulcio Root", subjectCn: "Test Fulcio Root",
    notBefore: rootBefore, notAfter: rootAfter, subjectSpkiDer: rootSpki,
    issuerPrivKey: rootKp.privateKey, isCa: true,
  });

  const repo = "lubusIN/gymie";
  const commit = "a".repeat(40);
  const toolingCommit = "b".repeat(40);
  const archiveSha256 = "c".repeat(64);
  const signerUri = `https://github.com/lubusIN/laravel-playground/.github/workflows/playground-prebuilt.yml@${toolingCommit}`;

  const leafDer = signX509({
    serial: 2, issuerCn: "Test Fulcio Root", subjectCn: "Fulcio Leaf",
    notBefore: leafBefore, notAfter: leafAfter, subjectSpkiDer: leafSpki,
    issuerPrivKey: rootKp.privateKey, isCa: false,
    extensions: [
      derSeq(derOid("2.5.29.37"), derOctet(derSeq(derOid("1.3.6.1.5.5.7.3.3")))), // codeSigning
      derSeq(derOid("1.3.6.1.4.1.57264.1.8"), derOctet(derUtf8("https://token.actions.githubusercontent.com"))),
      derSeq(derOid("1.3.6.1.4.1.57264.1.9"), derOctet(derUtf8(signerUri))),
      derSeq(derOid("1.3.6.1.4.1.57264.1.10"), derOctet(derUtf8(toolingCommit))),
      derSeq(derOid("1.3.6.1.4.1.57264.1.12"), derOctet(derUtf8(`https://github.com/${repo}`))),
      derSeq(derOid("1.3.6.1.4.1.57264.1.13"), derOctet(derUtf8(commit))),
    ],
  });

  const payloadObj = {
    _type: "https://in-toto.io/Statement/v1",
    subject: [{ name: "workspace.zip", digest: { sha256: archiveSha256 } }],
    predicateType: "https://slsa.dev/provenance/v1",
    predicate: {},
  };
  const payloadBytes = Buffer.from(JSON.stringify(payloadObj));
  const payloadType = "application/vnd.in-toto+json";
  const pae = Buffer.concat([
    Buffer.from(`DSSEv1 ${payloadType.length} ${payloadType} ${payloadBytes.length} `),
    payloadBytes,
  ]);
  const dsseSigner = createSign("SHA256");
  dsseSigner.update(pae);
  const dsseSig = dsseSigner.sign(leafKp.privateKey);

  const payloadHashHex = createHash("sha256").update(payloadBytes).digest("hex");
  const rekorBodyObj = {
    apiVersion: "0.0.1",
    kind: "dsse",
    spec: {
      payloadHash: { algorithm: "sha256", value: payloadHashHex },
      signatures: [{ signature: dsseSig.toString("base64") }],
    },
  };
  const canonicalizedBodyBytes = Buffer.from(JSON.stringify(rekorBodyObj));
  const canonicalizedBodyB64 = canonicalizedBodyBytes.toString("base64");
  const logIdBytes = createHash("sha256").update(rekorSpki).digest();
  const integratedTime = Math.floor(now.getTime() / 1000);

  let tlogEntry;
  if (useMerkleProof) {
    const leafHash = createHash("sha256").update(Buffer.concat([Buffer.from([0x00]), canonicalizedBodyBytes])).digest();
    const siblingHash = createHash("sha256").update("sibling").digest();
    const rootHash = createHash("sha256").update(Buffer.concat([Buffer.from([0x01]), leafHash, siblingHash])).digest();
    const rootHashB64 = rootHash.toString("base64");
    const noteBody = `rekor.sigstore.dev - 2\n2\n${rootHashB64}\n`;
    const checkpointSig = cryptoSign(null, Buffer.from(noteBody), rekorKp.privateKey);
    const sigPayload = Buffer.concat([logIdBytes.subarray(0, 4), checkpointSig]).toString("base64");
    tlogEntry = {
      logIndex: "0",
      logId: { keyId: logIdBytes.toString("base64") },
      integratedTime: String(integratedTime),
      canonicalizedBody: canonicalizedBodyB64,
      inclusionProof: {
        logIndex: "0",
        treeSize: "2",
        rootHash: rootHashB64,
        hashes: [siblingHash.toString("base64")],
        checkpoint: { envelope: `${noteBody}\n— log2025-1.rekor.sigstore.dev ${sigPayload}\n` },
      },
    };
  } else {
    const setPayload = JSON.stringify({
      body: canonicalizedBodyB64,
      integratedTime,
      logID: logIdBytes.toString("hex"),
      logIndex: 42,
    });
    const setSigner = createSign("SHA256");
    setSigner.update(setPayload);
    const setSig = setSigner.sign(rekorKp.privateKey);
    tlogEntry = {
      logIndex: "42",
      logId: { keyId: logIdBytes.toString("base64") },
      integratedTime: String(integratedTime),
      canonicalizedBody: canonicalizedBodyB64,
      inclusionPromise: { signedEntryTimestamp: setSig.toString("base64") },
    };
  }

  const bundle = {
    mediaType: "application/vnd.dev.sigstore.bundle.v0.3+json",
    verificationMaterial: {
      certificate: { rawBytes: leafDer.toString("base64") },
      tlogEntries: [tlogEntry],
    },
    dsseEnvelope: {
      payloadType,
      payload: payloadBytes.toString("base64"),
      signatures: [{ sig: dsseSig.toString("base64") }],
    },
  };

  const trustedRoot = {
    certificateAuthorities: [{
      uri: "https://fulcio.test",
      validFor: { start: rootBefore.toISOString(), end: rootAfter.toISOString() },
      certs: [rootDer.toString("base64")],
    }],
    tlogs: [{
      baseUrl: "https://rekor.test",
      hashAlgorithm: "SHA2_256",
      logId: logIdBytes.toString("base64"),
      keyDetails: useMerkleProof ? "PKIX_ED25519" : "PKIX_ECDSA_P256_SHA_256",
      rawBytes: rekorSpki.toString("base64"),
      validFor: { start: rootBefore.toISOString() },
    }],
    timestampAuthorities: [],
  };

  return {
    bundle,
    trustedRoot,
    expected: {
      repository: repo,
      commit,
      archiveSha256,
      archiveName: "workspace.zip",
      toolingRepository: "lubusIN/laravel-playground",
      playgroundCommit: toolingCommit,
    },
  };
}

test("verifies valid Fulcio + Rekor SET attestation bundle offline", async () => {
  const { bundle, trustedRoot, expected } = buildFulcioBundleFixture({ useMerkleProof: false });
  const verified = await verifyAttestationBundle(bundle, expected, trustedRoot);
  assert.equal(verified.repository, expected.repository);
  assert.equal(verified.commit, expected.commit);
  assert.equal(verified.archiveSha256, expected.archiveSha256);
});

test("verifies valid Fulcio + Rekor Ed25519 Merkle inclusion proof & checkpoint offline", async () => {
  const { bundle, trustedRoot, expected } = buildFulcioBundleFixture({ useMerkleProof: true });
  const verified = await verifyAttestationBundle(bundle, expected, trustedRoot);
  assert.equal(verified.archiveSha256, expected.archiveSha256);
});

test("rejects tampered repository, commit, workflow, archive digest, or Merkle proof", async () => {
  const { bundle, trustedRoot, expected } = buildFulcioBundleFixture({ useMerkleProof: true });
  await assert.rejects(() => verifyAttestationBundle(bundle, { ...expected, repository: "other/app" }, trustedRoot), /repository mismatch/);
  await assert.rejects(() => verifyAttestationBundle(bundle, { ...expected, commit: "d".repeat(40) }, trustedRoot), /commit mismatch/);
  await assert.rejects(() => verifyAttestationBundle(bundle, { ...expected, toolingRepository: "evil/fork" }, trustedRoot), /workflow identity mismatch/);
  await assert.rejects(() => verifyAttestationBundle(bundle, { ...expected, archiveSha256: "e".repeat(64) }, trustedRoot), /digest mismatch/);

  const tamperedProof = structuredClone(bundle);
  tamperedProof.verificationMaterial.tlogEntries[0].inclusionProof.hashes[0] = Buffer.alloc(32, 7).toString("base64");
  await assert.rejects(() => verifyAttestationBundle(tamperedProof, expected, trustedRoot), /Merkle inclusion proof mismatch/);
});
