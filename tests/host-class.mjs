import assert from 'node:assert/strict';
import { hostClassForIp, hostFromUrl, hostPattern, isFakeIp, isPublicIp }
  from '../src/host-class.ts';

assert.equal(isFakeIp('198.18.0.0'), true);
assert.equal(isFakeIp('198.18.0.1'), true);
assert.equal(isFakeIp('198.18.255.255'), true);
assert.equal(isFakeIp('198.19.0.0'), false);
assert.equal(isFakeIp('::ffff:198.18.5.6'), true);
assert.equal(isFakeIp('2001:2::20'), true);
assert.equal(isFakeIp('2001:2:0:0:0:0:0:1'), true);
assert.equal(isFakeIp('2001:2:1::1'), false);
assert.equal(isFakeIp('8.8.8.8'), false);
assert.equal(isFakeIp('not-an-ip'), false);

assert.equal(isPublicIp('8.8.8.8'), true);
assert.equal(isPublicIp('1.1.1.1'), true);
assert.equal(isPublicIp('172.32.0.1'), true);
assert.equal(isPublicIp('100.128.0.1'), true);
for (const value of [
  '198.18.0.1', '198.19.0.1', '10.0.0.1', '172.16.0.1', '172.31.255.255',
  '192.168.1.1', '127.0.0.1', '169.254.1.1', '100.64.0.1', '0.0.0.0',
  '224.0.0.1', '255.255.255.255', '192.0.2.1', '203.0.113.5'
]) {
  assert.equal(isPublicIp(value), false, value);
}
assert.equal(isPublicIp('2606:4700::1'), true);
assert.equal(isPublicIp('::1'), false);
assert.equal(isPublicIp('fdfe:dcba:9876::1'), false);
assert.equal(isPublicIp('fe80::1'), false);
assert.equal(isPublicIp('2001:db8::1'), false);
assert.equal(isPublicIp('2001:2::20'), false);

assert.equal(hostClassForIp('198.18.1.2'), 'spoof');
assert.equal(hostClassForIp('2001:2::20'), 'spoof');
assert.equal(hostClassForIp('8.8.8.8'), 'native');
assert.equal(hostClassForIp('127.0.0.1'), null);
assert.equal(hostClassForIp('192.168.1.10'), null);

assert.equal(hostFromUrl('https://A.Example.Test:8443/path'), 'a.example.test');
assert.equal(hostFromUrl('file:///tmp/test.html'), null);
assert.equal(hostFromUrl('not a url'), null);
assert.equal(hostPattern('a.example.test'), '*://a.example.test/*');
assert.equal(hostPattern('bad host'), null);

console.log('PASS  host classification boundaries');
