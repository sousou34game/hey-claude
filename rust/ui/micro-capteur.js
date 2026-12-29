// Capture du micro par paquets de 32 ms (16 kHz) : la page y mesure le volume et découpe les phrases.
registerProcessor('capteur', class extends AudioWorkletProcessor {
  constructor() { super(); this.b = new Float32Array(512); this.n = 0 }
  process(e) {
    const x = e[0][0]; if (!x) return true
    for (let i = 0; i < x.length; i++) { this.b[this.n++] = x[i]; if (this.n === 512) { this.port.postMessage(this.b.slice()); this.n = 0 } }
    return true
  }
})
