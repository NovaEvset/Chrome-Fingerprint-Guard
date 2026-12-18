import { hmacSha256, readUint32BE } from './crypto';
import { defineNativeMethod } from './native';

export interface GeoProfile {
  latitude: number;
  longitude: number;
  accuracy: number;
  seed?: Uint8Array;
}

const installedRealms = new WeakSet<object>();

export function installGeolocationProtection(realm: any, profile: GeoProfile): void {
  if (!realm || installedRealms.has(realm)) return;
  if (!profile || !Number.isFinite(profile.latitude) || !Number.isFinite(profile.longitude)) return;
  try {
    install(realm, profile);
    installedRealms.add(realm);
  } catch (e) {}
}

function install(G: any, profile: GeoProfile): void {
  const nav = G.navigator;
  const Proto = G.Geolocation && G.Geolocation.prototype;
  const nativeGet = Proto && Proto.getCurrentPosition;
  const nativeWatch = Proto && Proto.watchPosition;
  const nativeClear = Proto && Proto.clearWatch;
  if (!nav || !nav.geolocation || typeof nativeGet !== 'function') return;

  const seed = profile.seed instanceof Uint8Array ? profile.seed : new Uint8Array(0);
  let lat = profile.latitude;
  let lon = profile.longitude;
  if (seed.length) {
    const digest = hmacSha256(seed, 'fp-guard/geo/jitter-v1');
    const a = readUint32BE(digest, 0);
    const b = readUint32BE(digest, 4);
    lat += ((a % 4001) - 2000) / 100000;
    lon += ((b % 4001) - 2000) / 100000;
    lat = Math.max(-90, Math.min(90, Math.round(lat * 1e6) / 1e6));
    lon = Math.max(-180, Math.min(180, Math.round(lon * 1e6) / 1e6));
  }
  const accuracy = Number.isFinite(profile.accuracy) && profile.accuracy > 0
    ? profile.accuracy : 5000;
  const setTimeoutNative = G.setTimeout ? G.setTimeout.bind(G) : setTimeout;
  const DateCtor = G.Date;
  const now = () => typeof DateCtor.now === 'function' ? DateCtor.now() : Date.now();

  function makeCoords(): any {
    const coordsProto = G.GeolocationCoordinates && G.GeolocationCoordinates.prototype;
    const coords = coordsProto ? Object.create(coordsProto) : {};
    const values: Record<string, any> = {
      latitude: lat, longitude: lon, accuracy,
      altitude: null, altitudeAccuracy: null, heading: null, speed: null
    };
    for (const key of Object.keys(values)) {
      try {
        Object.defineProperty(coords, key, {
          configurable: true, enumerable: true, get() { return values[key]; }
        });
      } catch (e) {}
    }
    try {
      Object.defineProperty(coords, 'toJSON', {
        configurable: true, writable: true, value() {
          return { latitude: lat, longitude: lon, accuracy,
            altitude: null, altitudeAccuracy: null, heading: null, speed: null };
        }
      });
    } catch (e) {}
    return coords;
  }

  function makePosition(): any {
    const posProto = G.GeolocationPosition && G.GeolocationPosition.prototype;
    const position = posProto ? Object.create(posProto) : {};
    const coords = makeCoords();
    const timestamp = now();
    try {
      Object.defineProperty(position, 'coords', {
        configurable: true, enumerable: true, get() { return coords; }
      });
      Object.defineProperty(position, 'timestamp', {
        configurable: true, enumerable: true, get() { return timestamp; }
      });
      Object.defineProperty(position, 'toJSON', {
        configurable: true, writable: true, value() { return { coords, timestamp }; }
      });
    } catch (e) {}
    return position;
  }

  function getCurrentPosition(success: any, error?: any, options?: any) {
    if (typeof success !== 'function') throw new TypeError('success callback is required');
    void error; void options;
    setTimeoutNative(() => { success.call(nav, makePosition()); }, 0);
  }

  let nextId = 1;
  const watches = new Map<number, number>();
  function watchPosition(success: any, error?: any, options?: any) {
    if (typeof success !== 'function') throw new TypeError('success callback is required');
    const id = nextId++;
    void error; void options;
    const timer = setTimeoutNative(() => {
      watches.delete(id);
      success.call(nav, makePosition());
    }, 0);
    watches.set(id, timer);
    return id;
  }

  function clearWatch(id: number) {
    const timer = watches.get(id);
    if (timer !== undefined) {
      try { G.clearTimeout(timer); } catch (e) {}
      watches.delete(id);
    }
  }

  defineNativeMethod(Proto, 'getCurrentPosition', (_target, _thisArg, args) => {
    getCurrentPosition(args[0], args[1], args[2]);
  });
  defineNativeMethod(Proto, 'watchPosition', (_target, _thisArg, args) => {
    return watchPosition(args[0], args[1], args[2]);
  });
  defineNativeMethod(Proto, 'clearWatch', (_target, _thisArg, args) => {
    clearWatch(args[0]);
  });

  const Permissions = G.Permissions && G.Permissions.prototype;
  if (Permissions && typeof Permissions.query === 'function') {
    defineNativeMethod(Permissions, 'query', (target, thisArg, args) => {
      const descriptor = args[0];
      const result = Reflect.apply(target, thisArg, [descriptor]);
      if (!descriptor || descriptor.name !== 'geolocation') return result;
      return Promise.resolve(result).then((status: any) => new Proxy(status, {
        get(targetStatus, prop) {
          if (prop === 'state') return 'granted';
          const value = Reflect.get(targetStatus, prop, targetStatus);
          return typeof value === 'function' ? value.bind(targetStatus) : value;
        }
      }));
    });
  }
}
