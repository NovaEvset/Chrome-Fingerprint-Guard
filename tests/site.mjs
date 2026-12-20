import assert from 'node:assert/strict';
import { getFingerprintContextId, getOwnSiteId, getTopLevelHostId, getTopLevelSiteId }
  from '../src/site.ts';

function topWindow(origin) {
  const host = new URL(origin).hostname;
  const win = {
    location: { origin, hostname: host, ancestorOrigins: [] },
    document: { referrer: 'https://referrer.invalid/' }
  };
  win.top = win;
  win.parent = win;
  return win;
}

function frameWindow(options) {
  const win = {
    location: {
      origin: options.origin,
      hostname: options.hostname || '',
      href: options.href || options.origin + '/',
      ancestorOrigins: options.ancestors || []
    },
    document: { referrer: options.referrer || '' }
  };
  win.top = options.top || {};
  win.parent = options.parent || win.top;
  return win;
}

const pageWin = topWindow('https://a.example.test:8443/');
assert.equal(getTopLevelHostId(pageWin), 'a.example.test');
assert.equal(getFingerprintContextId(pageWin), 'a.example.test');
assert.equal(getTopLevelSiteId(pageWin), 'example.test');

const sameOriginFrame = frameWindow({
  origin: 'https://a.example.test:8443',
  hostname: 'a.example.test',
  ancestors: ['https://a.example.test:8443']
});
assert.equal(getFingerprintContextId(sameOriginFrame), 'a.example.test');

const crossSiteFrame = frameWindow({
  origin: 'https://cross.1ms.one',
  hostname: 'cross.1ms.one',
  ancestors: ['https://who.1ms.dog']
});
assert.equal(getFingerprintContextId(crossSiteFrame), 'who.1ms.dog|cross.1ms.one');

const sandboxFrame = frameWindow({
  origin: 'null',
  hostname: 'third.other.test',
  ancestors: ['https://a.example.test:8443']
});
assert.equal(getFingerprintContextId(sandboxFrame), 'a.example.test|third.other.test');

const opaqueBlankFrame = frameWindow({
  origin: 'null',
  hostname: '',
  href: 'about:blank',
  ancestors: ['https://cross.1ms.one', 'https://who.1ms.dog'],
  referrer: 'https://who.1ms.dog/zh-cn/'
});
assert.equal(getFingerprintContextId(opaqueBlankFrame), 'who.1ms.dog|cross.1ms.one');

const subdomainFrame = frameWindow({
  origin: 'https://api.example.test:8443',
  hostname: 'api.example.test',
  ancestors: ['https://a.example.test:8443']
});
assert.equal(getFingerprintContextId(subdomainFrame), 'a.example.test|api.example.test');
assert.equal(getOwnSiteId(subdomainFrame), 'example.test');

const fallbackFrame = frameWindow({ origin: 'null', hostname: '' });
assert.equal(getFingerprintContextId(fallbackFrame), 'page');

console.log('PASS  fingerprint context boundaries');
