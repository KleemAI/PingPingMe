// word-extractor has no types of its own: the part Office uses (reading a Word 97–2003 .doc).
declare module "word-extractor" {
  class Document {
    getBody(): string;
    getHeaders(options?: { includeFooters?: boolean }): string;
    getFootnotes(): string;
  }
  export default class WordExtractor {
    extract(source: string | Buffer): Promise<Document>;
  }
}
