import { hmacSha256, readUint32BE } from './crypto';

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

  try {
    Object.defineProperty(Proto, 'getCurrentPosition', {
      configurable: true, writable: true, enumerable: true, value: getCurrentPosition
    });
    Object.defineProperty(Proto, 'watchPosition', {
      configurable: true, writable: true, enumerable: true, value: watchPosition
    });
    Object.defineProperty(Proto, 'clearWatch', {
      configurable: true, writable: true, enumerable: true, value: clearWatch
    });
  } catch (e) {}

  const Permissions = G.Permissions && G.Permissions.prototype;
  const nativeQuery = Permissions && Permissions.query;
  if (typeof nativeQuery === 'function') {
    try {
      Object.defineProperty(Permissions, 'query', {
        configurable: true, writable: true, enumerable: true,
        value: function (this: any, descriptor: any) {
          const result = Reflect.apply(nativeQuery, this, [descriptor]);
          if (!descriptor || descriptor.name !== 'geolocation') return result;
          return Promise.resolve(result).then((status: any) => new Proxy(status, {
            get(target, prop) {
              if (prop === 'state') return 'granted';
              const value = Reflect.get(target, prop, target);
              return typeof value === 'function' ? value.bind(target) : value;
            }
          }));
        }
      });
    } catch (e) {}
  }
}
