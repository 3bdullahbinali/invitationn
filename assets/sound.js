/* The garden opens independently of either sound. */
(function () {
  'use strict';

  window.createInvitationSound = function (options) {
    var button = options.button, label = button.querySelector('[data-sound-label]');
    var music = options.music, lead = 2.45;
    // A previously cached copy of the invitation may lack the audio element.
    if (!music) {
      music = new Audio('assets/garden-music.mp3');
      music.loop = true;
      music.setAttribute('playsinline', '');
    }
    var armed = false, muted = false, hidden = document.hidden, entering = false, revealed = false;
    var playing = false, waiting = false, blocked = false, generation = 0;
    var watchdog = 0, lastTime = -1, lastStart = 0, scrollRetry = false, retriedTouch = false;
    var Context = window.AudioContext || window.webkitAudioContext;
    var context, gain, buffer, noise, wipeMedia, idle, endTimer, rescueTimer;
    var moving = false, loading = false, useMedia = !Context, resumeAt = -Infinity;
    var motion = 0, activePointer = null, startedElsewhere = false;

    function allowed() { return !muted && !hidden; }
    function render() {
      var state = 'ready', text = 'الصوت مفعّل', title = 'كتم الصوت';
      if (muted || blocked) {
        state = muted ? 'muted' : 'blocked';
        title = text = 'تشغيل الصوت';
      } else if (revealed) {
        state = playing ? 'playing' : 'loading';
        if (!playing) { text = 'تحميل الصوت'; title = 'إعادة محاولة تشغيل الصوت'; }
      }
      if (button.dataset.state === state && label.textContent === text) return;
      button.dataset.state = state;
      button.setAttribute('aria-label', title);
      button.setAttribute('aria-pressed', String(!muted && !blocked));
      button.setAttribute('title', title);
      label.textContent = text;
    }

    // Never suspend the browser's music player when the brush stops.
    function fade(value) {
      if (!gain) return;
      try {
        gain.gain.setTargetAtTime(value, context.currentTime, value ? .009 : .014);
      } catch (_) { try { gain.gain.value = value; } catch (_) {} }
    }
    function cutNoise() {
      clearTimeout(endTimer);
      if (!noise) return;
      var old = noise; noise = null;
      try { old.stop(); } catch (_) {}
      try { old.disconnect(); } catch (_) {}
    }
    function stopWipe() {
      clearTimeout(idle); clearTimeout(rescueTimer);
      if (!moving && !noise) return;
      moving = false; motion++;
      if (wipeMedia) { try { wipeMedia.pause(); } catch (_) {} }
      if (noise) {
        fade(0);
        clearTimeout(endTimer);
        endTimer = setTimeout(cutNoise, 65);
      }
    }
    function nativeWipe(temporary) {
      if (!allowed() || !moving || entering) return;
      if (!temporary) useMedia = true;
      cutNoise();
      try {
        if (!wipeMedia) {
          wipeMedia = new Audio(options.wipeUrl);
          wipeMedia.setAttribute('playsinline', '');
          wipeMedia.loop = true;
          try { wipeMedia.volume = .48; } catch (_) {}
        }
        if (!wipeMedia.paused) return;
        var play = wipeMedia.play();
        if (play && play.catch) play.catch(function () {});
      } catch (_) {}
    }
    function startWipe() {
      if (!allowed() || !moving || entering) return;
      if (useMedia) { nativeWipe(); return; }
      if (!context || context.state !== 'running' || !buffer) return;
      if (wipeMedia && !wipeMedia.paused) return;
      clearTimeout(rescueTimer); clearTimeout(endTimer);
      try {
        if (!noise) {
          noise = context.createBufferSource();
          noise.buffer = buffer; noise.loop = true;
          noise.connect(gain); noise.start();
        }
        fade(.48);
      } catch (_) { nativeWipe(); }
    }

    // Only this short sample is decoded with Web Audio. Fetch before first touch.
    var sample = window.fetch ? fetch(options.wipeUrl).then(function (r) {
      return r.ok ? r.arrayBuffer() : null;
    }).catch(function () { return null; }) : Promise.resolve(null);

    function unlock(isRelease) {
      if (!allowed() || entering) return;
      if (useMedia) return;
      try {
        if (!context) {
          context = new Context();
          gain = context.createGain(); gain.gain.value = 0;
          gain.connect(context.destination);
          context.onstatechange = function () {
            if (context && context.state === 'running' && !useMedia && !noise) startWipe();
          };
        }
        if (context.state !== 'running' && (isRelease || Date.now() - resumeAt > 75)) {
          resumeAt = Date.now();
          var result = context.resume();
          if (result && result.catch) result.catch(function () {});
        }
        if (loading) return;
        loading = true;
        sample.then(function (bytes) {
          if (entering || useMedia) return;
          if (!bytes) { useMedia = true; nativeWipe(); return; }
          function failed() { useMedia = true; nativeWipe(); }
          try {
            context.decodeAudioData(bytes, function (audio) {
              if (entering || useMedia) return;
              buffer = audio; startWipe();
            }, failed);
          } catch (_) { failed(); }
        });
      } catch (_) { useMedia = true; nativeWipe(); }
    }

    function move() {
      if (!allowed() || entering) return;
      clearTimeout(idle);
      idle = setTimeout(stopWipe, 150);
      if (moving) return;
      moving = true;
      var current = ++motion;
      startWipe();
      if (!noise && !useMedia) {
        rescueTimer = setTimeout(function () {
          if (current === motion && moving && !noise && !entering) nativeWipe(true);
        }, 125);
      }
    }

    // Start the native player from the actual gesture. Its file begins with
    // 2.45 seconds of silence and a baked-in fade for phones with fixed volume.
    // Skip the remaining silence only once the veil has finished fading.
    var skipped = false;
    function skipLead() {
      if (!revealed || skipped || music.readyState < 1) return;
      if (music.currentTime >= lead - .03) { skipped = true; return; }
      try {
        if (!music.seekable.length || music.seekable.end(0) < lead) return;
        skipped = true; music.currentTime = lead; lastTime = music.currentTime;
      } catch (_) { skipped = false; }
    }
    function fail(attempt) {
      if (attempt !== generation || !allowed() || !armed) return;
      clearTimeout(watchdog);
      waiting = playing = false; blocked = true;
      render();
    }
    function watch() {
      clearTimeout(watchdog);
      if (!revealed || !allowed() || blocked) return;
      var current = generation;
      watchdog = setTimeout(function () {
        if (current !== generation || !allowed()) return;
        if (music.paused || music.error || Math.abs(music.currentTime - lastTime) < .01) {
          fail(current);
        } else {
          lastTime = music.currentTime; watch();
        }
      }, 4500);
    }
    function live() {
      if (!allowed() || music.paused || !armed) return;
      waiting = false; blocked = false; playing = true;
      skipLead(); lastTime = music.currentTime; watch(); render();
    }
    function startMusic(retry) {
      if (!allowed() || !armed) return;
      if (!music.paused && !blocked && (playing || (waiting && !retry))) { skipLead(); return; }
      if (waiting && !retry) return;
      var reset = music.error || (retry && blocked && !music.paused && revealed);
      var current = ++generation;
      waiting = true; blocked = false; playing = false; lastStart = Date.now();
      try {
        if (reset) {
          music.load(); skipped = false;
        }
        var request = music.play();
        if (request && request.then) request.then(function () {
          if (generation === current) live();
        }, function () { fail(current); });
        skipLead(); lastTime = music.currentTime; watch();
      } catch (_) { fail(current); }
      render();
    }
    function arm() {
      if (armed) return;
      armed = true;
      startMusic(false);
    }
    function prepare() {
      if (!entering) {
        entering = true; stopWipe();
        setTimeout(function () {
          cutNoise();
          if (context) {
            try {
              context.onstatechange = null;
              var result = context.close();
              if (result && result.catch) result.catch(function () {});
            } catch (_) {}
          }
          context = null; buffer = null; gain = null;
        }, 100);
      }
      arm();
    }
    function reveal() {
      if (revealed) return;
      revealed = true;
      if (!entering) prepare();
      else if (allowed()) {
        skipLead();
        if (!blocked && !waiting && !playing) startMusic(false);
        watch();
      }
      render();
    }
    function pause() {
      generation++; clearTimeout(watchdog);
      waiting = playing = false; stopWipe();
      try { music.pause(); } catch (_) {}
      render();
    }
    music.addEventListener('playing', live);
    music.addEventListener('canplay', skipLead);
    music.addEventListener('loadedmetadata', skipLead);
    music.addEventListener('timeupdate', function () {
      if (!allowed() || !armed || music.paused) return;
      if (revealed && music.currentTime < .8 && lastTime > lead + 1) skipped = false;
      if (revealed && !skipped) skipLead();
      var advanced = Math.abs(music.currentTime - lastTime) > .015;
      if (advanced && !music.seeking && (blocked || !playing)) live();
      if (advanced) { lastTime = music.currentTime; if (playing) watch(); }
    });
    music.addEventListener('pause', function () {
      if (!music.paused || !allowed() || !armed || music.ended || waiting) return;
      fail(generation);
    });
    music.addEventListener('error', function () { fail(generation); });

    // Some browsers authorize media only on touchend, not pointerdown/move.
    function gesture(e) {
      if (!allowed() || button.contains(e.target)) return;
      if (!armed) {
        if (e.type === 'touchend' && context && context.state !== 'running') unlock(true);
        return;
      }
      if (playing && !music.paused && !blocked) return;
      if (waiting) {
        // A WebKit play request can remain pending until a real touchend.
        if (e.type !== 'touchend' || retriedTouch) return;
        retriedTouch = true;
      }
      if (blocked && scrollRetry && e.type !== 'touchend' && Date.now() - lastStart < 300) return;
      scrollRetry = true; startMusic(true);
    }
    ['pointerup','touchend','click','keydown'].forEach(function (type) {
      document.addEventListener(type, gesture, {capture:true, passive:true});
    });
    document.addEventListener('pointerdown', function (e) {
      startedElsewhere = !button.contains(e.target);
      activePointer = startedElsewhere ? null : {x:e.clientX, y:e.clientY};
    }, {capture:true, passive:true});
    button.addEventListener('click', function (e) {
      if (e.detail && (startedElsewhere || (activePointer && Math.hypot(e.clientX - activePointer.x, e.clientY - activePointer.y) > 12))) {
        activePointer = null; return;
      }
      activePointer = null;
      if (muted || blocked || (revealed && waiting && !playing)) {
        muted = false;
        if (armed) startMusic(true); else unlock();
      } else {
        muted = true; pause();
      }
      render();
    });
    function setHidden(value) {
      if (hidden === value) return;
      hidden = value;
      if (hidden) pause();
      else if (allowed() && armed) startMusic(false);
    }
    document.addEventListener('visibilitychange', function () { setHidden(document.hidden); });
    window.addEventListener('pagehide', function () { setHidden(true); });
    window.addEventListener('pageshow', function () { setHidden(document.hidden); });
    render();
    return {arm:arm, unlock:unlock, move:move, stopWipe:stopWipe, prepare:prepare, reveal:reveal};
  };
})();
