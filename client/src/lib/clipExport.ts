// Recorte do replay (editor de clipes): tira o trecho escolhido do MP4 de 2 min, no próprio aparelho. O vídeo é
// copiado sem recodificar sempre que dá (o replay tem quadro-chave a cada segundo); só o começo do trecho é
// recodificado quando ele cai no meio de dois quadros-chave, para o recorte começar exatamente onde a pessoa marcou.
// O arquivo sai com o índice no começo (fastStart), para o feed começar a tocar antes de baixar tudo.
import { ALL_FORMATS, BlobSource, BufferTarget, Conversion, Input, Mp4OutputFormat, Output } from 'mediabunny';

export async function cutClip(file: Blob, start: number, end: number, onProgress?: (p: number) => void): Promise<Blob> {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() });
    const conversion = await Conversion.init({ input, output, trim: { start, end }, showWarnings: false });
    if (!conversion.isValid) throw new Error('Não deu para recortar este replay neste navegador.');
    if (onProgress) conversion.onProgress = (p) => onProgress(p);
    await conversion.execute();
    const buf = output.target.buffer;
    if (!buf) throw new Error('O recorte saiu vazio. Tente de novo.');
    return new Blob([buf], { type: 'video/mp4' });
  } finally {
    input.dispose();
  }
}
