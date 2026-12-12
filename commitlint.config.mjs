// Commit messages follow Conventional Commits (https://www.conventionalcommits.org):
//   feat: add a mute key
//   fix(voice): stop when Pi or omp dies
// The commit-msg hook and CI both check this.

const ATTRIBUTION = /^(co-authored-by:|.*generated with )/im;

export default {
  extends: ['@commitlint/config-conventional'],
  plugins: [
    {
      rules: {
        // AGENTS.md: commits carry no attribution lines.
        /** @param {{ raw: string }} commit */
        'no-attribution': ({ raw }) => [
          !ATTRIBUTION.test(raw),
          'remove the "Co-Authored-By:" or "Generated with" line',
        ],
      },
    },
  ],
  rules: { 'no-attribution': [2, 'always'] },
};
