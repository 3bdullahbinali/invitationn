/* Invitation audio. A gesture unlocks the context; reveal controls the music. */
(function () {
  'use strict';

  window.createInvitationSound = function (options) {
    var button = options.button;
    var label = button && button.querySelector('[data-sound-label]');
    var Context = window.AudioContext || window.webkitAudioContext;
    var context = null, noWebAudio = !Context;
    var touched = false, muted = false, revealed = false;
    var hidden = document.hidden, moving = false;
    var idleTimer = 0, wipeStopTimer = 0, suspendTimer = 0;
    var wipeLevel = .48, songLevel = .72;

    function track(url) {
      var item = {url: url, buffer: null, gain: null, source: null,
        decoding: false, fallback: noWebAudio, media: null, blocked: false};
      /* Fetch ahead of the first gesture, without starting any playback. */
      item.bytes = window.fetch ? fetch(url).then(function (response) {
        if (!response.ok) throw new Error('Audio load failed');
        return response.arrayBuffer();
      }).catch(function () { return null; }) : Promise.resolve(null);
      return item;
    }

    var wipe = track(options.wipeUrl), song = track(options.songUrl);

    function allowed() { return touched && !muted && !hidden; }
    function playing(item) {
      return item.fallback ? !!(item.media && !item.media.paused && !item.media.ended && !item.blocked) :
        !!(item.source && context && context.state === 'running');
    }

    function updateButton() {
      if (!button) return;
      var state = 'ready', text = 'الصوت', title = 'كتم الصوت';
      if (muted) {
        state = 'muted'; text = title = 'تشغيل الصوت';
      } else if (revealed) {
        if (playing(song)) {
          state = 'playing'; text = title = 'كتم الصوت';
        } else if (!song.fallback && !song.buffer && song.decoding) {
          state = 'loading'; text = 'تحميل الصوت';
        } else {
          state = song.media && song.media.error ? 'error' : 'blocked';
          text = title = 'تشغيل الصوت';
        }
      } else if (touched) {
        text = 'كتم الصوت';
      }
      button.dataset.state = state;
      button.setAttribute('aria-label', title);
      button.setAttribute('title', title);
      button.setAttribute('aria-pressed', String(!muted));
      if (label) label.textContent = text;
    }

    function ramp(gain, value, seconds) {
      if (!gain || !context) return;
      var parameter = gain.gain, now = context.currentTime;
      if (parameter.cancelAndHoldAtTime) parameter.cancelAndHoldAtTime(now);
      else {
        var current = parameter.value;
        parameter.cancelScheduledValues(now);
        parameter.setValueAtTime(current, now);
      }
      parameter.linearRampToValueAtTime(value, now + seconds);
    }

    function mediaFor(item) {
      if (item.media) return item.media;
      var media = new Audio(item.url);
      media.preload = 'auto'; media.loop = true;
      media.setAttribute('playsinline', '');
      media.volume = item === wipe ? wipeLevel : songLevel;
      media.addEventListener('error', updateButton);
      media.addEventListener('playing', updateButton);
      media.addEventListener('pause', updateButton);
      item.media = media;
      return media;
    }

    function playMedia(item) {
      if (!allowed() || (item === wipe && (!moving || revealed))) return;
      var media = mediaFor(item);
      media.muted = false;
      try {
        var result = media.play();
        if (result && result.then) result.then(function () {
          item.blocked = false;
          if (!allowed() || (item === wipe && (!moving || revealed))) media.pause();
          updateButton();
        }).catch(function () { item.blocked = true; updateButton(); });
      } catch (_) { item.blocked = true; }
      updateButton();
    }

    function fallback(item) {
      item.fallback = true;
      mediaFor(item);
      if (item === song) startSong(); else startWipe();
      updateButton();
    }

    function decode(item) {
      if (item.decoding || item.fallback || !context) return;
      item.decoding = true;
      item.bytes.then(function (bytes) {
        if (!bytes) throw new Error('Audio unavailable');
        return new Promise(function (resolve, reject) {
          /* The callback form also works on older Safari versions. */
          context.decodeAudioData(bytes.slice(0), resolve, reject);
        });
      }).then(function (buffer) {
        item.buffer = buffer;
        if (item === song) startSong(); else startWipe();
        updateButton();
      }).catch(function () { fallback(item); });
    }

    function ensureContext() {
      if (context || noWebAudio) return;
      try {
        context = new Context();
        [wipe, song].forEach(function (item) {
          item.gain = context.createGain(); item.gain.gain.value = 0;
          item.gain.connect(context.destination);
          decode(item);
        });
        context.addEventListener('statechange', function () {
          if (context.state === 'running') {
            if (!allowed()) pauseAll(true);
            else { startWipe(); startSong(); }
          }
          updateButton();
        });
      } catch (_) {
        noWebAudio = true;
        wipe.fallback = song.fallback = true;
      }
    }

    function resumeContext() {
      if (!context || !allowed() || context.state === 'closed') return;
      /* Never gate later gestures on a possibly pending resume() promise. */
      try {
        var result = context.resume();
        if (result && result.then) result.then(function () {
          if (!allowed()) pauseAll(true);
          else if (context.state === 'running') { startWipe(); startSong(); }
          updateButton();
        }).catch(updateButton);
      } catch (_) { updateButton(); }
    }

    function primeMedia(item) {
      if (!item.fallback || revealed || !allowed()) return;
      var media = mediaFor(item);
      /* Authorize this element in the gesture, without playing its contents. */
      media.muted = true;
      try {
        var result = media.play();
        if (result && result.then) result.then(function () {
          if (revealed && item === song && allowed()) {
            media.currentTime = 0; media.muted = false;
          } else {
            media.pause();
            try { media.currentTime = 0; } catch (_) {}
            media.muted = false;
            if (item === wipe) startWipe();
          }
        }).catch(function () { media.muted = false; });
        else { media.pause(); media.muted = false; }
      } catch (_) { media.muted = false; }
    }

    function unlock() {
      touched = true;
      ensureContext();
      if (allowed()) {
        clearTimeout(suspendTimer);
        /* These operations stay synchronous inside the original gesture. */
        resumeContext();
        if (context && context.state !== 'closed') {
          try {
            var silent = context.createBufferSource();
            silent.buffer = context.createBuffer(1, 1, context.sampleRate);
            silent.connect(context.destination); silent.start(0);
            silent.onended = function () { silent.disconnect(); };
          } catch (_) {}
        }
        primeMedia(song);
        startWipe(); startSong();
      }
      updateButton();
    }

    function startWipe() {
      if (!allowed() || !moving || revealed) return;
      clearTimeout(wipeStopTimer);
      if (wipe.fallback) { playMedia(wipe); return; }
      if (!wipe.buffer || !context || context.state !== 'running') return;
      if (!wipe.source) {
        try {
          var source = context.createBufferSource();
          source.buffer = wipe.buffer; source.loop = true;
          source.connect(wipe.gain); wipe.source = source;
          source.start(0);
          source.onended = function () {
            source.disconnect(); if (wipe.source === source) wipe.source = null;
          };
        } catch (_) { fallback(wipe); return; }
      }
      ramp(wipe.gain, wipeLevel, .035);
    }

    function move() {
      if (revealed || hidden) return;
      moving = true;
      clearTimeout(idleTimer);
      idleTimer = setTimeout(stopWipe, 140);
      startWipe();
    }

    function stopWipe() {
      moving = false;
      clearTimeout(idleTimer); clearTimeout(wipeStopTimer);
      if (wipe.media) {
        wipe.media.pause();
        try { wipe.media.currentTime = 0; } catch (_) {}
      }
      if (!wipe.source) return;
      ramp(wipe.gain, 0, .07);
      /* Keep one source while fading, so a fresh movement can reuse it. */
      wipeStopTimer = setTimeout(function () {
        if (moving && !revealed && allowed()) return;
        if (wipe.source) {
          var source = wipe.source; wipe.source = null;
          try { source.stop(); } catch (_) {}
        }
      }, 80);
    }

    function startSong() {
      if (!revealed || !allowed()) return;
      if (song.fallback) { playMedia(song); return; }
      if (!song.buffer || !context || context.state !== 'running') return;
      if (!song.source) {
        try {
          var source = context.createBufferSource();
          source.buffer = song.buffer; source.loop = true;
          source.connect(song.gain); song.source = source;
          source.start(0);
          ramp(song.gain, songLevel, .7);
        } catch (_) { fallback(song); return; }
      } else ramp(song.gain, songLevel, .2);
      updateButton();
    }

    function reveal() {
      if (revealed) return;
      revealed = true;
      stopWipe(); startSong(); updateButton();
    }

    function pauseAll(immediate) {
      stopWipe(); clearTimeout(suspendTimer);
      [wipe, song].forEach(function (item) { if (item.media) item.media.pause(); });
      if (!context || context.state === 'closed') return;
      ramp(song.gain, 0, immediate ? .005 : .06);
      function suspend() {
        if (allowed()) return;
        try {
          var result = context.suspend();
          if (result && result.then) result.then(function () {
            /* A quick unmute may have happened while suspend was pending. */
            if (allowed()) resumeContext();
            updateButton();
          }).catch(updateButton);
        } catch (_) {}
      }
      if (immediate) suspend(); else suspendTimer = setTimeout(suspend, 70);
    }

    if (button) button.addEventListener('click', function () {
      var retry = revealed && !playing(song) && button.dataset.state !== 'loading';
      if (muted || retry) {
        muted = false;
        if (song.media && song.media.error) song.media.load();
        unlock();
      } else {
        muted = true; pauseAll(false); updateButton();
      }
    });

    function setHidden(value) {
      hidden = value;
      if (hidden) pauseAll(true);
      else if (allowed()) {
        resumeContext(); startSong();
      }
      updateButton();
    }
    document.addEventListener('visibilitychange', function () { setHidden(document.hidden); });
    window.addEventListener('pagehide', function () { setHidden(true); });
    window.addEventListener('pageshow', function () { setHidden(document.hidden); });
    /* Decode silently in advance; only unlock() may resume for playback. */
    ensureContext();
    updateButton();

    return {unlock: unlock, move: move, stopWipe: stopWipe, reveal: reveal};
  };
})();
