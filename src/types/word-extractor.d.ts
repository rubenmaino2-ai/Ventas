// Tipos mínimos de word-extractor (no trae los suyos): lo que usa src/lib/pedidos/word.ts.
declare module "word-extractor" {
  type Documento = {
    getBody(): string;
    getHeaders(o?: { includeFooters?: boolean }): string;
    getFooters(): string;
    getTextboxes(o?: { includeHeadersAndFooters?: boolean; includeBody?: boolean }): string;
  };
  export default class WordExtractor {
    extract(fuente: string | Buffer): Promise<Documento>;
  }
}
