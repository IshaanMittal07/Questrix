/** "1 step", "2 steps". English plurals with an "s". */
export function plural(n: number, word: string) {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}
