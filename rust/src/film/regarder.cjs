// Hey Claude : quand Claude essaie une page dans un navigateur, ce navigateur accepte d'être regardé.
// Il n'écoute que ce PC, le temps de l'essai. Rien d'autre n'est changé.
'use strict'
if (process.env.HEY_CLAUDE_FENETRE) try {
  const cp = require('child_process'), avant = cp.spawn
  cp.spawn = function (prog, args, ...reste) {
    if (Array.isArray(args) && args.includes('--remote-debugging-pipe') && !args.some(a => /^--remote-debugging-port/.test(a))) args = ['--remote-debugging-port=0', ...args]
    return avant.call(this, prog, args, ...reste)
  }
} catch { /* sans film, l'essai marche pareil */ }
