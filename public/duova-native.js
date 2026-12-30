// DUOVA Android Native Bridge (progressive enhancement — dormant outside Android APK)
(function () {
  'use strict';
  if (typeof window === 'undefined' || !window.DuovaNative) return;

  try {
    if (window.localStorage.getItem('aov_design') === 'classic') {
      window.localStorage.setItem('aov_design', 'glass');
    }
    if (document && document.documentElement) {
      document.documentElement.dataset.design = 'glass';
    }
  } catch {}

  var native = window.DuovaNative;
  var SYNC_KEYS = {
    aov_player_id: true,
    aov_psec: true,
    aov_name: true,
    aov_rooms: true,
    aov_rkeys: true,
    aov_discreet_push: true
  };
  var syncTimer = 0;
  var permResolvers = [];

  function safeJsonParse(raw, fallback) {
    try {
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function syncToNative() {
    syncTimer = 0;
    try {
      var rooms = safeJsonParse(window.localStorage.getItem('aov_rooms'), []);
      var rkeys = safeJsonParse(window.localStorage.getItem('aov_rkeys'), {});
      var payload = {
        pid: window.localStorage.getItem('aov_player_id') || '',
        psec: window.localStorage.getItem('aov_psec') || '',
        name: window.localStorage.getItem('aov_name') || '',
        rooms: Array.isArray(rooms) ? rooms : [],
        rkeys: rkeys && typeof rkeys === 'object' ? rkeys : {},
        discreet: window.localStorage.getItem('aov_discreet_push') === '1'
      };
      native.syncState(JSON.stringify(payload));
    } catch {}
  }

  function scheduleSync() {
    if (syncTimer) return;
    syncTimer = setTimeout(syncToNative, 40);
  }

  // Migrate/seed from native Android prefs on first launch after installing updated APK
  try {
    var boot = safeJsonParse(native.getBootstrapStateJson(), null);
    if (boot && typeof boot === 'object') {
      var seeded = window.localStorage.getItem('aov_native_seeded') === '1';
      if (!seeded) {
        if (!window.localStorage.getItem('aov_player_id') && boot.pid) {
          window.localStorage.setItem('aov_player_id', String(boot.pid));
        }
        if (!window.localStorage.getItem('aov_psec') && boot.psec) {
          window.localStorage.setItem('aov_psec', String(boot.psec));
        }
        if (!window.localStorage.getItem('aov_name') && boot.name) {
          window.localStorage.setItem('aov_name', String(boot.name));
        }
        if (boot.discreet && !window.localStorage.getItem('aov_discreet_push')) {
          window.localStorage.setItem('aov_discreet_push', '1');
        }
        if (Array.isArray(boot.rooms) && boot.rooms.length) {
          var curRooms = safeJsonParse(window.localStorage.getItem('aov_rooms'), []);
          var mergedRooms = [];
          var seenRooms = {};
          (Array.isArray(curRooms) ? curRooms : []).concat(boot.rooms).forEach(function (c) {
            var code = String(c || '').trim().toUpperCase();
            if (/^[A-Z0-9]{5}$/.test(code) && !seenRooms[code]) {
              seenRooms[code] = true;
              mergedRooms.push(code);
            }
          });
          if (mergedRooms.length) {
            window.localStorage.setItem('aov_rooms', JSON.stringify(mergedRooms));
          }
        }
        if (boot.rkeys && typeof boot.rkeys === 'object') {
          var curKeys = safeJsonParse(window.localStorage.getItem('aov_rkeys'), {});
          var mergedKeys = Object.assign({}, boot.rkeys, curKeys && typeof curKeys === 'object' ? curKeys : {});
          if (Object.keys(mergedKeys).length) {
            window.localStorage.setItem('aov_rkeys', JSON.stringify(mergedKeys));
          }
        }
        window.localStorage.setItem('aov_native_seeded', '1');
      }
      syncToNative();
    }
  } catch {}

  // Auto-migrate legacy Render APK installs to the active Vercel server (zero copy-paste)
  try {
    var TARGET_SERVER = 'https://duova-zeta.vercel.app';
    if (typeof native.getServerUrl === 'function' && typeof native.setServerUrl === 'function') {
      var curServer = String(native.getServerUrl() || '').trim().replace(/\/+$/, '');
      var isLegacyRender = /^https:\/\/duova\.onrender\.com$/i.test(curServer) || /^https:\/\/duova\.onrender\.com$/i.test(String(location.origin || ''));
      var migratedFlag = '';
      try { migratedFlag = window.sessionStorage.getItem('duova_srv_migrated_vercel') || ''; } catch {}
      if ((!curServer || isLegacyRender) && migratedFlag !== '1' && String(location.origin || '') !== TARGET_SERVER) {
        try { window.sessionStorage.setItem('duova_srv_migrated_vercel', '1'); } catch {}
        syncToNative();
        native.setServerUrl(TARGET_SERVER);
        return;
      }
    }
  } catch {}

  // Watch localStorage writes/removals for credentials, rooms, keys, and discreet push flag
  try {
    var origSet = Storage.prototype.setItem;
    var origRem = Storage.prototype.removeItem;
    Storage.prototype.setItem = function (k, v) {
      origSet.call(this, k, v);
      if (this === window.localStorage && SYNC_KEYS[k]) scheduleSync();
    };
    Storage.prototype.removeItem = function (k) {
      origRem.call(this, k);
      if (this === window.localStorage && SYNC_KEYS[k]) scheduleSync();
    };
  } catch {}

  // Native Android notification permission & dispatch shim
  function NativeNotification(title, options) {
    var opts = options && typeof options === 'object' ? options : {};
    try {
      native.showNotification(
        String(title || 'DUOVA'),
        String(opts.body || ''),
        String(opts.tag || '')
      );
    } catch {}
  }

  Object.defineProperty(NativeNotification, 'permission', {
    configurable: true,
    get: function () {
      try {
        return native.getNotificationPermission() === 'granted' ? 'granted' : 'default';
      } catch {
        return 'default';
      }
    }
  });

  NativeNotification.requestPermission = function (cb) {
    return new Promise(function (resolve) {
      permResolvers.push(function (st) {
        if (typeof cb === 'function') {
          try { cb(st); } catch {}
        }
        resolve(st);
      });
      try {
        native.requestNotificationPermission();
      } catch {
        resolve('default');
      }
    });
  };

  window.__duovaResolveNotifPermission = function (status) {
    var st = status === 'granted' ? 'granted' : 'denied';
    var list = permResolvers.splice(0, permResolvers.length);
    for (var i = 0; i < list.length; i++) {
      try { list[i](st); } catch {}
    }
  };

  window.Notification = NativeNotification;

  // Native Android Share & Blob export bridge
  function blobToBase64(blob) {
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onerror = function () { reject(new Error('read_failed')); };
      fr.onload = function () {
        var res = String(fr.result || '');
        var idx = res.indexOf(',');
        resolve(idx >= 0 ? res.slice(idx + 1) : res);
      };
      fr.readAsDataURL(blob);
    });
  }

  window.DUOVA_NATIVE_DOWNLOAD = function (blob, filename) {
    return blobToBase64(blob)
      .then(function (b64) {
        native.shareFile(
          b64,
          String(filename || 'duova-export'),
          String(blob.type || 'application/octet-stream'),
          'DUOVA'
        );
        return true;
      })
      .catch(function () {
        return false;
      });
  };

  try {
    navigator.canShare = function (data) {
      return Boolean(data && (data.url || data.text || data.title || (Array.isArray(data.files) && data.files.length)));
    };
    navigator.share = function (data) {
      var d = data && typeof data === 'object' ? data : {};
      if (Array.isArray(d.files) && d.files.length && d.files[0]) {
        var f = d.files[0];
        return blobToBase64(f).then(function (b64) {
          native.shareFile(
            b64,
            String(f.name || 'duova-export'),
            String(f.type || 'application/octet-stream'),
            String(d.title || 'DUOVA')
          );
        });
      }
      native.shareText(
        String(d.title || 'DUOVA'),
        String(d.text || ''),
        String(d.url || '')
      );
      return Promise.resolve();
    };
    navigator.vibrate = function (pattern) {
      var ms = Array.isArray(pattern) ? Number(pattern[0] || 30) : Number(pattern || 30);
      try { native.vibrate(ms); } catch {}
      return true;
    };
  } catch {}

  window.DUOVA_APP_VERSION = function () {
    try {
      if (typeof native.getAppVersionJson === 'function') {
        var parsed = safeJsonParse(native.getAppVersionJson(), null);
        if (parsed && typeof parsed === 'object') return parsed;
      }
    } catch {}
    return { versionName: '1.0.0', versionCode: 1, otaBuild: '' };
  };

  window.DUOVA_OPEN_EXTERNAL = function (url) {
    try {
      if (typeof native.openUrl === 'function') {
        native.openUrl(String(url || ''));
        return true;
      }
    } catch {}
    return false;
  };

  window.DUOVA_REQUEST_ALL_PERMISSIONS = function () {
    try {
      if (typeof native.requestAllPermissions === 'function') {
        return Boolean(native.requestAllPermissions());
      }
    } catch {}
    return false;
  };

  window.DUOVA_CONSUME_SHARED_MEDIA = function () {
    try {
      if (typeof native.consumePendingSharedMediaJson === 'function') {
        var raw = native.consumePendingSharedMediaJson();
        var parsed = safeJsonParse(raw, null);
        if (parsed && typeof parsed.dataUrl === 'string' && parsed.dataUrl.indexOf('data:image/') === 0) {
          return parsed;
        }
      }
    } catch {}
    return null;
  };

  window.DUOVA_SYNC_WIDGET = function (payload) {
    try {
      if (typeof native.syncWidgetJson === 'function' && payload && typeof payload === 'object') {
        native.syncWidgetJson(JSON.stringify(payload));
        return true;
      }
    } catch {}
    return false;
  };
})();
