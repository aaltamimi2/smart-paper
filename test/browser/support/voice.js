// Runs in the page before the app does. Replaces the device's voice with one that says a word at a time, about as
// fast as a real one, and keeps a list of the words it really said. Chrome on Linux has no voice of its own.

/** @param {{ reportsWords: boolean, slower: number }} options */
export function pretendVoice({ reportsWords, slower }) {
  /** The words said so far: the text they were in, and which word of it */
  window.testSaid = [];
  /** While true, the voice says nothing, like a phone that has put the page to sleep */
  window.testSilent = false;
  /** How many times the voice still has to fail */
  window.testVoiceFailures = 0;

  let current = null;
  let timer = 0;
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
        window.testSaid.push({ text: utterance.text, word: next });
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
