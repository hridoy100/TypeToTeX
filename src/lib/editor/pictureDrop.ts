// Pasting or dropping a picture into the text. Text copied along with it (from Word or a
// spreadsheet, which add a picture of it) wins, as everywhere else.
import { EditorView } from "@codemirror/view";

const pictureIn = (data: DataTransfer | null) => [...(data?.files ?? [])].find((f) => /^image\/(png|jpeg|webp|gif|bmp|avif)$/.test(f.type));

export function pictureDrop(open: (picture: File) => void) {
  return EditorView.domEventHandlers({
    paste(e) {
      const picture = pictureIn(e.clipboardData);
      if (!picture || e.clipboardData?.getData("text/plain").trim()) return false;
      e.preventDefault();
      open(picture);
      return true;
    },
    drop(e, view) {
      const picture = pictureIn(e.dataTransfer);
      if (!picture) return false;
      e.preventDefault();
      const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
      if (pos !== null) view.dispatch({ selection: { anchor: pos } });
      open(picture);
      return true;
    },
  });
}
