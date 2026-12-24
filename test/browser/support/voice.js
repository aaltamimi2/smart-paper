// Runs in the page before the app does. Replaces the device's voice with one that says a word at a time, about as
// fast as a real one, and keeps a list of the words it really said. Chrome on Linux has no voice of its own.

/**
 * With `onSilent` it is an iPhone's voice while the phone is on silent: its words are only heard while the page plays
 * an audio file, and it ignores the page until it was used in a tap.
 * @param {{ reportsWords: boolean, slower: number, onSilent: boolean }} options
 */
export function pretendVoice({ reportsWords, slower, onSilent }) {
  /** The words said so far: the text they were in, and which word of it */
  window.testSaid = [];
  /** While true, the voice says nothing, like a phone that has put the page to sleep */
  window.testSilent = false;
  /** How many times the voice still has to fail */
  window.testVoiceFailures = 0;

  let current = null;
  let timer = 0;
  let isTap = false;
  let isUnlocked = !onSilent;
  if (onSilent) {
    window.addEventListener('click', () => {
      isTap = true;
      setTimeout(() => (isTap = false));
    }, true);
  }
  const isMuted = () => onSilent && (!window.testAudio || window.testAudio.paused);
  const voice = {
    speaking: false,
    getVoices: () => [],
    addEventListener() {},
    removeEventListener() {},
    cancel() {
      clearTimeout(timer);
      const cut = current;
      current = null;
      voice.speaking = false;
      if (cut) setTimeout(() => cut.onerror?.({ error: 'interrupted' }), 5);
    },
    speak(utterance) {
      isUnlocked ||= isTap;
      if (!isUnlocked) return;
      if (!utterance.text) {
        utterance.onend?.({});
        return;
      }
      if (window.testVoiceFailures > 0) {
        window.testVoiceFailures--;
        setTimeout(() => utterance.onerror?.({ error: 'synthesis-failed' }), 30);
        return;
      }
      current = utterance;
      voice.speaking = true;
      const words = [...utterance.text.matchAll(/\S+/g)];
      let next = 0;
      const sayWord = () => {
        if (current !== utterance || window.testSilent) return;
        if (next === words.length) {
          current = null;
          voice.speaking = false;
          utterance.onend?.({});
          return;
        }
        if (next === 0) utterance.onstart?.({});
        const { 0: word, index } = words[next];
        if (!isMuted()) window.testSaid.push({ text: utterance.text, word: next });
        if (reportsWords) {
          utterance.onboundary?.({ name: 'word', charIndex: index });
          // Real voices report the second half of "state-of-the-art" as a word too
          const hyphen = word.indexOf('-');
          if (hyphen > 0) setTimeout(() => current === utterance && utterance.onboundary?.({ name: 'word', charIndex: index + hyphen + 1 }), 60);
        }
        next++;
        timer = setTimeout(sayWord, ((140 + word.length * 28) * slower) / utterance.rate);
      };
      timer = setTimeout(sayWord, 70);
    },
  };
  Object.defineProperty(window, 'speechSynthesis', { value: voice });
  window.SpeechSynthesisUtterance = class {
    constructor(text) {
      this.text = text;
      this.rate = 1;
    }
  };

  // The element that plays recorded sound
  const { play } = HTMLMediaElement.prototype;
  HTMLMediaElement.prototype.play = function () {
    window.testAudio = this;
    return play.call(this);
  };
}

/** A microphone in a quiet room. `window.testTalk(ms)` talks into it. */
export function pretendMicrophone() {
  if (!navigator.mediaDevices) return;
  /** Every time the app asked for the microphone, what it got */
  window.testMicrophones = [];
  let context = null;
  let out = null;

  /** Sound that is as loud as `loudness` says at each second */
  const play = (seconds, loudness, loop) => {
    const sound = context.createBuffer(1, context.sampleRate * seconds, context.sampleRate);
    const samples = sound.getChannelData(0);
    for (let i = 0; i < samples.length; i++) {
      const at = i / context.sampleRate;
      samples[i] = loudness(at) * (0.8 * Math.sin(at * 2 * Math.PI * 180) + 0.4 * (Math.random() - 0.5));
    }
    const source = context.createBufferSource();
    source.buffer = sound;
    source.loop = loop;
    source.connect(out);
    source.start();
  };

  navigator.mediaDevices.getUserMedia = async () => {
    context = new AudioContext();
    await context.resume();
    out = context.createMediaStreamDestination();
    play(2, () => 0.002, true);
    window.testMicrophones.push(out.stream);
    return out.stream;
  };
  // Four syllables a second
  window.testTalk = (ms) => play(ms / 1000, (at) => 0.25 * (0.6 + 0.4 * Math.sin(at * 8 * Math.PI)), false);
}
