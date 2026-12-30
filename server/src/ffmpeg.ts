import { spawn } from 'node:child_process'

// Uploaded files are untrusted: only plain audio containers, and never the network or playlist formats that open other files.
export const INPUT = ['-nostdin', '-v', 'error', '-protocol_whitelist', 'file', '-format_whitelist', 'mp3,flac,mov,ogg,wav,w64,aiff,asf,ape,wv,aac,matroska']

export function ffmpeg(args: string[], opt: { stdout?: boolean; bin?: string; timeoutMs?: number } = {}): Promise<{ stdout: Buffer; stderr: string }> {
  return new Promise((ok, no) => {
    const p = spawn(opt.bin ?? 'ffmpeg', args, { stdio: ['ignore', opt.stdout ? 'pipe' : 'ignore', 'pipe'], timeout: opt.timeoutMs ?? 600_000 })
    const out: Buffer[] = []
    let err = ''
    p.stdout?.on('data', (b) => out.push(b))
    p.stderr!.on('data', (b) => { err = (err + b).slice(-8000) })
    p.on('error', no)
    p.on('close', (code) => (code === 0 ? ok({ stdout: Buffer.concat(out), stderr: err }) : no(new Error(err.trim().split('\n').at(-1) || `${opt.bin ?? 'ffmpeg'} stopped (${code})`))))
  })
}

export async function decode(path: string, rate: number, o: { start?: number; seconds?: number } = {}): Promise<Float32Array> {
  const { stdout } = await ffmpeg([...INPUT, ...(o.start ? ['-ss', o.start.toFixed(2)] : []), '-i', `file:${path}`, ...(o.seconds ? ['-t', String(o.seconds)] : []),
    '-map', '0:a:0', '-vn', '-ac', '1', '-ar', String(rate), '-f', 'f32le', 'pipe:1'], { stdout: true })
  const pcm = new Float32Array(stdout.length >> 2)
  Buffer.from(pcm.buffer).set(stdout.subarray(0, pcm.byteLength))
  return pcm
}
