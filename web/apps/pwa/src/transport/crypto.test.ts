import assert from 'node:assert/strict'
import { createHmac, hkdfSync } from 'node:crypto'
import { describe, it } from 'node:test'
import {
	computeHandshakeMac,
	decodeBase64Url,
	decodeManualSdp,
	defaultSignalingUrl,
	deriveAuthKey,
	deriveRoomId,
	deriveSignalKey,
	encodeBase64Url,
	encodeManualSdp,
	extractDtlsFingerprint,
	generateNonce,
	openSignalEnvelope,
	parsePairInput,
	sealSignalEnvelope,
	sha256Hex,
	validateAuthCode,
	validateSignalingUrl,
	verifyHandshakeMac,
} from './crypto'

const SAMPLE_CODE = 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCdE' // 43 chars
const CLIENT_FP =
	'01:23:45:67:89:AB:CD:EF:01:23:45:67:89:AB:CD:EF:01:23:45:67:89:AB:CD:EF:01:23:45:67:89:AB:CD:EF'
const DAEMON_FP =
	'FE:DC:BA:98:76:54:32:10:FE:DC:BA:98:76:54:32:10:FE:DC:BA:98:76:54:32:10:FE:DC:BA:98:76:54:32:10'

describe('P2P WebCrypto wire-contract compatibility', () => {
	it('validates auth codes matching Go rules (>= 32 printable non-whitespace ASCII)', () => {
		assert.equal(validateAuthCode(SAMPLE_CODE), true)
		assert.equal(validateAuthCode('a'.repeat(32)), true)
		assert.equal(validateAuthCode('a'.repeat(31)), false)
		assert.equal(validateAuthCode(`${'a'.repeat(31)} `), false)
		assert.equal(validateAuthCode(`${'a'.repeat(31)}\n`), false)
		assert.equal(validateAuthCode(''), false)
	})

	it('derives roomID identically to Go HMAC-SHA256(authCode, "jokateko-p2p-room-v1")', async () => {
		const roomId = await deriveRoomId(SAMPLE_CODE)
		const expected = createHmac('sha256', Buffer.from(SAMPLE_CODE, 'utf8'))
			.update('jokateko-p2p-room-v1')
			.digest('hex')
		assert.equal(roomId, expected)
		assert.match(roomId, /^[0-9a-f]{64}$/)
	})

	it('seals and opens AES-256-GCM signaling envelopes with roomID AAD', async () => {
		const roomId = await deriveRoomId(SAMPLE_CODE)
		const sigKey = await deriveSignalKey(SAMPLE_CODE)
		const msg = new TextEncoder().encode(
			JSON.stringify({ type: 'offer', sdp: 'v=0\r\n' }),
		)

		const sealed = await sealSignalEnvelope(sigKey, roomId, msg)
		assert.ok(!sealed.includes('='))
		const opened = await openSignalEnvelope(sigKey, roomId, sealed)
		assert.deepEqual(opened, msg)

		// Wrong AAD must fail authentication
		await assert.rejects(() =>
			openSignalEnvelope(sigKey, '0'.repeat(64), sealed),
		)

		// Wrong key must fail authentication
		const otherKey = await deriveSignalKey('Z'.repeat(43))
		await assert.rejects(() => openSignalEnvelope(otherKey, roomId, sealed))
	})

	it('extracts and normalizes SHA-256 DTLS fingerprints and fails closed on conflicts', () => {
		const lower = CLIENT_FP.toLowerCase()
		const sdp = `v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\na=fingerprint:sha-256 ${lower}\r\n`
		assert.equal(extractDtlsFingerprint(sdp), CLIENT_FP)

		// Duplicate identical fingerprints are allowed (media + session level)
		const dupSame = `${sdp}a=fingerprint:SHA-256 ${CLIENT_FP}\r\n`
		assert.equal(extractDtlsFingerprint(dupSame), CLIENT_FP)

		// Conflicting fingerprints must fail closed
		const conflict = `${sdp}a=fingerprint:sha-256 ${DAEMON_FP}\r\n`
		assert.throws(() => extractDtlsFingerprint(conflict), /Conflicting/)

		// Missing fingerprint must fail closed
		assert.throws(() => extractDtlsFingerprint('v=0\r\n'), /Missing/)

		// Extra non-sha-256 fingerprint algorithm (e.g. sha-512, sha-1) must fail closed
		const extraSha512 = `${sdp}a=fingerprint:sha-512 ${CLIENT_FP}:${CLIENT_FP}\r\n`
		assert.throws(
			() => extractDtlsFingerprint(extraSha512),
			/Unsupported DTLS fingerprint algorithm/,
		)
		const sha1Only = `v=0\r\na=fingerprint:sha-1 01:23:45:67:89:AB:CD:EF:01:23:45:67:89:AB:CD:EF:01:23:45:67\r\n`
		assert.throws(
			() => extractDtlsFingerprint(sha1Only),
			/Unsupported DTLS fingerprint algorithm/,
		)

		// Malformed fingerprint line without algorithm/value separator must fail closed
		const malformed = `${sdp}a=fingerprint:sha-256\r\n`
		assert.throws(() => extractDtlsFingerprint(malformed), /Malformed/)
	})

	it('validates signaling URLs matching Go CFG-013 (https or loopback http only)', () => {
		assert.equal(validateSignalingUrl(''), null)
		assert.equal(validateSignalingUrl('   '), null)
		assert.equal(validateSignalingUrl('https://signal.jokateko.dev'), null)
		assert.equal(validateSignalingUrl('https://signal.example.com:8443'), null)
		assert.equal(validateSignalingUrl('http://localhost:8787'), null)
		assert.equal(validateSignalingUrl('http://127.0.0.1:8787'), null)
		assert.equal(validateSignalingUrl('http://[::1]:8787'), null)

		// Reject non-loopback http:// and non-http(s) schemes
		assert.ok(validateSignalingUrl('http://signal.jokateko.dev'))
		assert.ok(validateSignalingUrl('http://192.168.1.50:8787'))
		assert.ok(validateSignalingUrl('http://evil.localhost.example.com'))
		assert.ok(validateSignalingUrl('ws://localhost:8787'))
		assert.ok(validateSignalingUrl('javascript:alert(1)'))
		assert.ok(validateSignalingUrl('not-a-url'))
	})

	it('resolves defaultSignalingUrl to local relay on loopback hosts and production relay otherwise', () => {
		assert.equal(defaultSignalingUrl('localhost'), 'http://localhost:8090')
		assert.equal(defaultSignalingUrl('LOCALHOST'), 'http://localhost:8090')
		assert.equal(defaultSignalingUrl(' 127.0.0.1 '), 'http://localhost:8090')
		assert.equal(defaultSignalingUrl('::1'), 'http://localhost:8090')
		assert.equal(defaultSignalingUrl('[::1]'), 'http://localhost:8090')

		assert.equal(
			defaultSignalingUrl('jokateko.dev'),
			'https://signal.jokateko.dev',
		)
		assert.equal(
			defaultSignalingUrl('192.168.1.50'),
			'https://signal.jokateko.dev',
		)
		assert.equal(
			defaultSignalingUrl('evil.localhost.example.com'),
			'https://signal.jokateko.dev',
		)
		assert.equal(defaultSignalingUrl(''), 'https://signal.jokateko.dev')
		assert.equal(defaultSignalingUrl(), 'https://signal.jokateko.dev')
	})

	it('computes and verifies DTLS-bound mutual handshake MACs matching Go HKDF + HMAC', async () => {
		const authKey = await deriveAuthKey(SAMPLE_CODE)
		const clientNonce = generateNonce()
		const serverNonce = generateNonce()

		const clientMac = await computeHandshakeMac(
			authKey,
			'client',
			CLIENT_FP,
			DAEMON_FP,
			clientNonce,
			serverNonce,
		)

		// Cross-verify against Node's crypto.hkdfSync + createHmac (exact Go algorithm)
		const rawAuthKey = Buffer.from(
			hkdfSync(
				'sha256',
				Buffer.from(SAMPLE_CODE, 'utf8'),
				Buffer.alloc(0),
				Buffer.from('jokateko-p2p-auth-v1', 'utf8'),
				32,
			),
		)
		const expectedClientMac = encodeBase64Url(
			createHmac('sha256', rawAuthKey)
				.update(
					`client|${CLIENT_FP}|${DAEMON_FP}|${clientNonce}|${serverNonce}`,
				)
				.digest(),
		)
		assert.equal(clientMac, expectedClientMac)

		// Verify daemon MAC in constant time
		const daemonMac = await computeHandshakeMac(
			authKey,
			'daemon',
			DAEMON_FP,
			CLIENT_FP,
			clientNonce,
			serverNonce,
		)
		assert.equal(
			await verifyHandshakeMac(
				authKey,
				'daemon',
				DAEMON_FP,
				CLIENT_FP,
				clientNonce,
				serverNonce,
				daemonMac,
			),
			true,
		)
		// Swapped fingerprints or role must fail
		assert.equal(
			await verifyHandshakeMac(
				authKey,
				'daemon',
				CLIENT_FP,
				DAEMON_FP,
				clientNonce,
				serverNonce,
				daemonMac,
			),
			false,
		)
		assert.equal(
			await verifyHandshakeMac(
				authKey,
				'client',
				DAEMON_FP,
				CLIENT_FP,
				clientNonce,
				serverNonce,
				daemonMac,
			),
			false,
		)
	})

	it('parses pairing URLs, fragments, and manual SDP payloads', async () => {
		const payload = {
			v: 1,
			code: SAMPLE_CODE,
			signal: 'https://signal.jokateko.dev',
			name: 'My Repo',
		}
		const encoded = encodeBase64Url(
			new TextEncoder().encode(JSON.stringify(payload)),
		)
		assert.deepEqual(
			parsePairInput(`https://jokateko.dev/#pair=${encoded}`),
			payload,
		)
		assert.deepEqual(parsePairInput(`#pair=${encoded}`), payload)
		assert.equal(parsePairInput('https://jokateko.dev/#pair=invalid!!!'), null)

		const manual = encodeManualSdp({ type: 'offer', sdp: 'v=0\r\n' })
		assert.deepEqual(decodeManualSdp(manual), {
			type: 'offer',
			sdp: 'v=0\r\n',
		})
		assert.deepEqual(decodeManualSdp('{"type":"answer","sdp":"v=0\\r\\n"}'), {
			type: 'answer',
			sdp: 'v=0\r\n',
		})

		const decoded = decodeBase64Url(encodeBase64Url(new Uint8Array([1, 2, 3])))
		assert.deepEqual(Array.from(decoded), [1, 2, 3])
		assert.equal(
			await sha256Hex(new TextEncoder().encode('hello')),
			'2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824',
		)
	})
})
