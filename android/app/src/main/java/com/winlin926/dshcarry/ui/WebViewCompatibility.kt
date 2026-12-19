package com.winlin926.dshcarry.ui

import com.winlin926.dshcarry.net.HostUrlPolicy
import java.net.URI

/**
 * Pure-JVM WebView compatibility policy plus the document-start polyfills used by older System WebView.
 *
 * - Chrome >= 120: native support, zero injection.
 * - Chrome 106..119 (and unknown UAs) with DOCUMENT_START_SCRIPT: polyfills injected before page scripts.
 * - Chrome < 106 or missing DOCUMENT_START_SCRIPT (e.g. Huawei/Honor Chromium 99): blocked upfront;
 *   users should update System WebView or install the bundled GeckoView build.
 */
internal object WebViewCompatibility {
    const val MIN_SUPPORTED_CHROME_MAJOR = 106
    const val NATIVE_CHROME_MAJOR = 120
    const val COMPAT_MARKER = "__dshCarryCompatV2"

    enum class CompatMode {
        NATIVE,
        DOCUMENT_START,
        BLOCK_TOO_OLD,
    }

    data class Decision(
        val chromeMajor: Int?,
        val mode: CompatMode,
    ) {
        val needsPolyfills: Boolean
            get() = mode != CompatMode.NATIVE

        val mustBlock: Boolean
            get() = mode == CompatMode.BLOCK_TOO_OLD
    }

    fun chromeMajor(userAgent: String?): Int? {
        if (userAgent.isNullOrBlank()) return null
        return Regex("(?:Chrome|Chromium)/(\\d+)").find(userAgent)?.groupValues?.getOrNull(1)?.toIntOrNull()
    }

    fun decide(userAgent: String?, documentStartSupported: Boolean): Decision {
        val major = chromeMajor(userAgent)
        val mode = when {
            major != null && major >= NATIVE_CHROME_MAJOR -> CompatMode.NATIVE
            major != null && major < MIN_SUPPORTED_CHROME_MAJOR -> CompatMode.BLOCK_TOO_OLD
            documentStartSupported -> CompatMode.DOCUMENT_START
            else -> CompatMode.BLOCK_TOO_OLD
        }
        return Decision(chromeMajor = major, mode = mode)
    }

    /** Only verify the DSH app document itself, never `/pair`, `/hosts`, or cross-origin pages. */
    fun isMainAppDocument(url: String?, expectedOrigin: String): Boolean {
        if (url.isNullOrBlank() || !HostUrlPolicy.sameOrigin(url, expectedOrigin)) return false
        val path = try {
            URI(url).rawPath
        } catch (_: Exception) {
            return false
        }
        return path.isNullOrEmpty() || path == "/" || path == "/index.html"
    }

    /**
     * Injected before page scripts on WebView providers that support DOCUMENT_START_SCRIPT.
     * Matches the API set in `src/boot/compat.ts` so both paths behave identically.
     */
    const val COMPAT_SCRIPT = """
(function () {
  'use strict';
  var root = typeof globalThis !== 'undefined' ? globalThis : window;
  function createDomError(name, message) {
    try {
      return new DOMException(message, name);
    } catch (e) {
      var error = new Error(message);
      error.name = name;
      return error;
    }
  }
  function defineMethod(target, key, value) {
    Object.defineProperty(target, key, {
      configurable: true,
      writable: true,
      enumerable: false,
      value: value
    });
  }
  function toObject(value, methodName) {
    if (value === null || value === undefined) {
      throw new TypeError(methodName + ' called on null or undefined');
    }
    return Object(value);
  }
  function toLength(value) {
    var num = Number(value);
    if (!isFinite(num) || num <= 0) return 0;
    return Math.min(Math.trunc(num), 9007199254740991);
  }
  function toIntegerOrInfinity(value) {
    var num = Number(value);
    if (isNaN(num) || num === 0) return 0;
    if (!isFinite(num)) return num;
    return Math.trunc(num);
  }
  function copyArrayLike(source, length) {
    var copy = new Array(length);
    for (var i = 0; i < length; i++) copy[i] = source[i];
    return copy;
  }
  function readIterable(iterable) {
    var list = [];
    if (iterable && typeof iterable !== 'string' && typeof Symbol !== 'undefined' && Symbol.iterator && typeof iterable[Symbol.iterator] === 'function') {
      var iterator = iterable[Symbol.iterator]();
      var step;
      while (!(step = iterator.next()).done) list.push(step.value);
      return list;
    }
    return Array.prototype.slice.call(iterable);
  }
  if (typeof Promise !== 'undefined') {
    if (typeof Promise.withResolvers !== 'function') {
      defineMethod(Promise, 'withResolvers', function withResolvers() {
        var resolve;
        var reject;
        var promise = new Promise(function (res, rej) {
          resolve = res;
          reject = rej;
        });
        return { promise: promise, resolve: resolve, reject: reject };
      });
    }
    if (typeof Promise.try !== 'function') {
      defineMethod(Promise, 'try', function promiseTry(callbackfn) {
        var args = Array.prototype.slice.call(arguments, 1);
        var Ctor = typeof this === 'function' ? this : Promise;
        return new Ctor(function (resolve) {
          resolve(callbackfn.apply(undefined, args));
        });
      });
    }
  }
  if (typeof AbortSignal !== 'undefined') {
    if (typeof AbortSignal.prototype.throwIfAborted !== 'function') {
      defineMethod(AbortSignal.prototype, 'throwIfAborted', function throwIfAborted() {
        if (!this.aborted) return;
        throw this.reason !== undefined ? this.reason : createDomError('AbortError', 'This operation was aborted.');
      });
    }
    if (typeof AbortController !== 'undefined') {
      if (typeof AbortSignal.any !== 'function') {
        defineMethod(AbortSignal, 'any', function any(signals) {
          var list = readIterable(signals);
          var controller = new AbortController();
          var entries = [];
          function cleanup() {
            for (var i = 0; i < entries.length; i++) {
              try {
                entries[i].signal.removeEventListener('abort', entries[i].listener);
              } catch (e) {
                // Ignore listener cleanup failures.
              }
            }
            entries = [];
          }
          function abortFrom(signal) {
            if (controller.signal.aborted) return;
            cleanup();
            var reason = signal.reason !== undefined ? signal.reason : createDomError('AbortError', 'The operation was aborted.');
            controller.abort(reason);
          }
          for (var i = 0; i < list.length; i++) {
            var signal = list[i];
            if (!signal || typeof signal.aborted !== 'boolean' || typeof signal.addEventListener !== 'function') {
              cleanup();
              throw new TypeError('AbortSignal.any requires AbortSignal instances');
            }
          }
          for (var j = 0; j < list.length; j++) {
            if (list[j].aborted) {
              abortFrom(list[j]);
              return controller.signal;
            }
          }
          for (var k = 0; k < list.length; k++) {
            (function (sig) {
              var listener = function () {
                abortFrom(sig);
              };
              entries.push({ signal: sig, listener: listener });
              sig.addEventListener('abort', listener);
            })(list[k]);
          }
          return controller.signal;
        });
      }
      if (typeof AbortSignal.timeout !== 'function') {
        defineMethod(AbortSignal, 'timeout', function timeout(milliseconds) {
          var controller = new AbortController();
          var delay = Number(milliseconds);
          if (!isFinite(delay) || delay < 0) delay = 0;
          setTimeout(function () {
            if (controller.signal.aborted) return;
            controller.abort(createDomError('TimeoutError', 'The operation timed out.'));
          }, delay);
          return controller.signal;
        });
      }
    }
  }
  if (typeof URL !== 'undefined') {
    if (typeof URL.canParse !== 'function') {
      defineMethod(URL, 'canParse', function canParse(input, base) {
        try {
          if (arguments.length > 1 && base !== undefined) new URL(input, base);
          else new URL(input);
          return true;
        } catch (e) {
          return false;
        }
      });
    }
    if (typeof URL.parse !== 'function') {
      defineMethod(URL, 'parse', function parse(input, base) {
        try {
          return arguments.length > 1 && base !== undefined ? new URL(input, base) : new URL(input);
        } catch (e) {
          return null;
        }
      });
    }
  }
  if (typeof Array !== 'undefined') {
    if (typeof Array.prototype.findLast !== 'function') {
      defineMethod(Array.prototype, 'findLast', function findLast(predicate, thisArg) {
        var obj = toObject(this, 'Array.prototype.findLast');
        var len = toLength(obj.length);
        if (typeof predicate !== 'function') throw new TypeError('predicate must be a function');
        for (var k = len - 1; k >= 0; k--) {
          var value = obj[k];
          if (predicate.call(thisArg, value, k, obj)) return value;
        }
        return undefined;
      });
    }
    if (typeof Array.prototype.findLastIndex !== 'function') {
      defineMethod(Array.prototype, 'findLastIndex', function findLastIndex(predicate, thisArg) {
        var obj = toObject(this, 'Array.prototype.findLastIndex');
        var len = toLength(obj.length);
        if (typeof predicate !== 'function') throw new TypeError('predicate must be a function');
        for (var k = len - 1; k >= 0; k--) {
          if (predicate.call(thisArg, obj[k], k, obj)) return k;
        }
        return -1;
      });
    }
    if (typeof Array.prototype.toReversed !== 'function') {
      defineMethod(Array.prototype, 'toReversed', function toReversed() {
        var obj = toObject(this, 'Array.prototype.toReversed');
        var len = toLength(obj.length);
        var out = new Array(len);
        for (var k = 0; k < len; k++) out[k] = obj[len - 1 - k];
        return out;
      });
    }
    if (typeof Array.prototype.toSorted !== 'function') {
      defineMethod(Array.prototype, 'toSorted', function toSorted(compareFn) {
        if (compareFn !== undefined && typeof compareFn !== 'function') {
          throw new TypeError('compareFn must be a function or undefined');
        }
        var obj = toObject(this, 'Array.prototype.toSorted');
        var len = toLength(obj.length);
        return copyArrayLike(obj, len).sort(compareFn);
      });
    }
    if (typeof Array.prototype.toSpliced !== 'function') {
      defineMethod(Array.prototype, 'toSpliced', function toSpliced(start, deleteCount) {
        var obj = toObject(this, 'Array.prototype.toSpliced');
        var len = toLength(obj.length);
        var relativeStart = toIntegerOrInfinity(start);
        var actualStart = relativeStart === -Infinity ? 0 : relativeStart < 0 ? Math.max(len + relativeStart, 0) : Math.min(relativeStart, len);
        var items = Array.prototype.slice.call(arguments, 2);
        var actualDeleteCount;
        if (arguments.length === 0) actualDeleteCount = 0;
        else if (arguments.length === 1) actualDeleteCount = len - actualStart;
        else actualDeleteCount = Math.min(Math.max(toIntegerOrInfinity(deleteCount), 0), len - actualStart);
        var out = new Array(len + items.length - actualDeleteCount);
        var i = 0;
        for (; i < actualStart; i++) out[i] = obj[i];
        for (var j = 0; j < items.length; j++) out[i++] = items[j];
        var r = actualStart + actualDeleteCount;
        while (r < len) out[i++] = obj[r++];
        return out;
      });
    }
    if (typeof Array.prototype.with !== 'function') {
      defineMethod(Array.prototype, 'with', function arrayWith(index, value) {
        var obj = toObject(this, 'Array.prototype.with');
        var len = toLength(obj.length);
        var relativeIndex = toIntegerOrInfinity(index);
        var actualIndex = relativeIndex >= 0 ? relativeIndex : len + relativeIndex;
        if (!isFinite(actualIndex) || actualIndex < 0 || actualIndex >= len) {
          throw new RangeError('Invalid index');
        }
        var out = copyArrayLike(obj, len);
        out[actualIndex] = value;
        return out;
      });
    }
    if (typeof Array.fromAsync !== 'function') {
      defineMethod(Array, 'fromAsync', function fromAsync(asyncItems, mapfn, thisArg) {
        if (mapfn !== undefined && typeof mapfn !== 'function') {
          return Promise.reject(new TypeError('mapfn must be a function'));
        }
        if (asyncItems === null || asyncItems === undefined) {
          return Promise.reject(new TypeError('Array.fromAsync requires an iterable or array-like object'));
        }
        var Ctor = typeof this === 'function' ? this : Array;
        var out = new Ctor();
        var asyncIter = typeof Symbol !== 'undefined' && Symbol.asyncIterator ? asyncItems[Symbol.asyncIterator] : undefined;
        var syncIter = typeof Symbol !== 'undefined' && Symbol.iterator ? asyncItems[Symbol.iterator] : undefined;
        if (typeof asyncIter === 'function') {
          var iterator = asyncIter.call(asyncItems);
          var index = 0;
          return (function next() {
            return Promise.resolve(iterator.next()).then(function (step) {
              if (step.done) {
                out.length = index;
                return out;
              }
              var mapped = mapfn ? mapfn.call(thisArg, step.value, index) : step.value;
              return Promise.resolve(mapped).then(function (value) {
                out[index++] = value;
                return next();
              });
            });
          })();
        }
        var values = typeof syncIter === 'function' ? readIterable(asyncItems) : copyArrayLike(asyncItems, toLength(asyncItems.length));
        var i = 0;
        return (function nextSync() {
          if (i >= values.length) {
            out.length = i;
            return Promise.resolve(out);
          }
          return Promise.resolve(values[i]).then(function (resolved) {
            var mapped = mapfn ? mapfn.call(thisArg, resolved, i) : resolved;
            return Promise.resolve(mapped).then(function (value) {
              out[i++] = value;
              return nextSync();
            });
          });
        })();
      });
    }
  }
  if (typeof Object !== 'undefined' && typeof Object.groupBy !== 'function') {
    defineMethod(Object, 'groupBy', function groupBy(items, callbackfn) {
      if (typeof callbackfn !== 'function') throw new TypeError('callbackfn must be a function');
      var list = readIterable(items);
      var result = Object.create(null);
      for (var i = 0; i < list.length; i++) {
        var rawKey = callbackfn(list[i], i);
        var key = typeof rawKey === 'symbol' ? rawKey : String(rawKey);
        if (Object.prototype.hasOwnProperty.call(result, key)) result[key].push(list[i]);
        else result[key] = [list[i]];
      }
      return result;
    });
  }
  if (typeof Map !== 'undefined' && typeof Map.groupBy !== 'function') {
    defineMethod(Map, 'groupBy', function groupBy(items, callbackfn) {
      if (typeof callbackfn !== 'function') throw new TypeError('callbackfn must be a function');
      var list = readIterable(items);
      var result = new Map();
      for (var i = 0; i < list.length; i++) {
        var key = callbackfn(list[i], i);
        var group = result.get(key);
        if (group) group.push(list[i]);
        else result.set(key, [list[i]]);
      }
      return result;
    });
  }
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function' && typeof crypto.randomUUID !== 'function') {
    defineMethod(crypto, 'randomUUID', function randomUUID() {
      return '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, function (c) {
        return (Number(c) ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (Number(c) / 4)))).toString(16);
      });
    });
  }
  try {
    Object.defineProperty(root, '__dshCarryCompatV2', { configurable: true, value: 1 });
  } catch (e) {
    root.__dshCarryCompatV2 = 1;
  }
})();
"""

    /**
     * Checks whether the actual runtime APIs required by DSH are present, regardless of whether they
     * came from the browser natively, from DOCUMENT_START_SCRIPT, or from `/rc/boot.js`.
     * Returns `"skip"` for non-app pages (e.g. HTTP 403 unpaired notice at `/`) to avoid false positives.
     */
    const val VERIFY_SCRIPT =
        "(function(){try{if(!globalThis.__DSH_REMOTE_CONTROL__&&!document.getElementById('root'))return 'skip';return typeof Promise.withResolvers==='function'&&typeof Promise.try==='function'&&typeof AbortSignal!=='undefined'&&typeof AbortSignal.prototype.throwIfAborted==='function'&&typeof AbortSignal.any==='function'&&typeof AbortSignal.timeout==='function'&&typeof URL.canParse==='function'&&typeof URL.parse==='function'&&typeof Array.prototype.findLast==='function'&&typeof Array.prototype.findLastIndex==='function'&&typeof Array.prototype.toReversed==='function'&&typeof Array.prototype.toSorted==='function'&&typeof Array.prototype.toSpliced==='function'&&typeof Array.prototype.with==='function'&&typeof Array.fromAsync==='function'&&typeof Object.groupBy==='function'&&typeof Map.groupBy==='function'?'true':'false'}catch(e){return 'false'}})()"
}
