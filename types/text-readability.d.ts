/**
 * `text-readability` ships no types. Only the members this project calls are
 * declared here; the package exposes more.
 */
declare module 'text-readability' {
  const readability: {
    fleschReadingEase(text: string): number;
    fleschKincaidGrade(text: string): number;
    syllableCount(text: string): number;
    lexiconCount(text: string, removePunctuation?: boolean): number;
    sentenceCount(text: string): number;
  };
  export default readability;
}
