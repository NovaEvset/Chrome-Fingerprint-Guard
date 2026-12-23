import assert from 'node:assert/strict';
import { hostClassForIp, hostFromUrl, hostPattern, isFakeIp } from '../src/host-class.ts';

assert.equal(isFakeIp('198.18.0.0'), true);
assert.equal(isFakeIp('198.18.0.1'), true);
assert.equal(isFakeIp('198.18.255.255'), true);
assert.equal(isFakeIp('198.17.255.255'), false);
assert.equal(isFakeIp('198.19.0.0'), true);
assert.equal(isFakeIp('198.19.255.255'), true);
assert.equal(isFakeIp('198.20.0.0'), false);
assert.equal(isFakeIp('::ffff:198.18.5.6'), true);
assert.equal(isFakeIp('::ffff:198.19.5.6'), true);
assert.equal(isFakeIp('2001:2::20'), true);
assert.equal(isFakeIp('2001:2:0:0:0:0:0:1'), true);
assert.equal(isFakeIp('2001:2:1::1'), false);
assert.equal(isFakeIp('2001:db8::1'), false);
assert.equal(isFakeIp('fdfe:dcba:9876::1'), true);
assert.equal(isFakeIp('fdfe:dcba:9876:0:1:2:3:4'), true);
assert.equal(isFakeIp('fdfe:dcba:9876:1::1'), false);
assert.equal(isFakeIp('8.8.8.8'), false);
assert.equal(isFakeIp('127.0.0.1'), false);
assert.equal(isFakeIp('not-an-ip'), false);

assert.equal(hostClassForIp('198.18.1.2'), 'spoof');
assert.equal(hostClassForIp('198.19.1.2'), 'spoof');
assert.equal(hostClassForIp('2001:2::20'), 'spoof');
assert.equal(hostClassForIp('fdfe:dcba:9876::1'), 'spoof');
assert.equal(hostClassForIp('8.8.8.8'), 'native');
assert.equal(hostClassForIp('2606:4700::1'), 'native');
assert.equal(hostClassForIp('127.0.0.1'), 'native');
assert.equal(hostClassForIp('192.168.1.10'), 'native');
assert.equal(hostClassForIp(''), 'native');
assert.equal(hostClassForIp('not-an-ip'), 'native');

assert.equal(hostFromUrl('https://A.Example.Test:8443/path'), 'a.example.test');
assert.equal(hostFromUrl('file:///tmp/test.html'), null);
assert.equal(hostFromUrl('not a url'), null);
assert.equal(hostPattern('a.example.test'), '*://a.example.test/*');
assert.equal(hostPattern('bad host'), null);

console.log('PASS  host classification boundaries');
