import { MAX_FRAME_CHARS } from "./secureChannel";

// TCP delivers a stream of text in pieces of any size. A frame is one line: this puts the pieces
// back together and hands out complete lines. A line that grows past the limit means the other side
// is not speaking our protocol, so it is reported instead of buffered forever.
export class LineFramer {
  private pending = "";

  // Returns the complete frames in `chunk` (empty lines are ignored), or null if a frame is too long.
  push(chunk: string): string[] | null {
    this.pending += chunk;
    const frames: string[] = [];
    let newline = this.pending.indexOf("\n");
    while (newline !== -1) {
      const line = this.pending.slice(0, newline).replace(/\r$/, "");
      this.pending = this.pending.slice(newline + 1);
      if (line.length > 0) frames.push(line);
      newline = this.pending.indexOf("\n");
    }
    if (this.pending.length > MAX_FRAME_CHARS) return null;
    return frames;
  }
}
