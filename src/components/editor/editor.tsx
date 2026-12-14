import React, { useState, useEffect, useRef } from "react";
import AceEditor from "react-ace";
import "ace-builds/src-noconflict/mode-html";
import "ace-builds/src-noconflict/mode-css";
import "ace-builds/src-noconflict/theme-vibrant_ink";
import "ace-builds/src-noconflict/ext-emmet";

// Import emmet and attach to window for ace-emmet extension
import emmet from "emmet-core";
if (typeof window !== "undefined") {
  (window as Window & { emmet?: typeof emmet }).emmet = emmet;
}

export interface EditorProps {
  onChange?: (newValue: string) => void;
  defaultValue?: string | null;
  className: string;
  /** Ace language mode. Classic games use html. */
  mode?: "html" | "css";
  /** Editor height (CSS). Defaults to nearly full screen. */
  height?: string;
}

export const Editor = ({
  onChange,
  defaultValue,
  className,
  mode = "html",
  height = "calc(100vh - 10px)",
  ...props
}: EditorProps) => {
  const [editorValue, setEditorValue] = useState(defaultValue || "");
  const editorRef = useRef<AceEditor>(null);

  // Enable Emmet after editor mounts
  useEffect(() => {
    if (editorRef.current) {
      const editor = editorRef.current.editor;
      if (editor) {
        editor.setOption("enableEmmet" as any, true);
      }
    }
  }, []);

  const update = (value: string) => {
    setEditorValue(value);
    onChange && onChange(value);
  };

  return (
    <AceEditor
      ref={editorRef}
      className={className}
      mode={mode}
      theme="vibrant_ink"
      onChange={update}
      height={height}
      width="100%"
      value={editorValue}
      editorProps={{ $blockScrolling: Infinity }}
      enableBasicAutocompletion={false}
      enableLiveAutocompletion={false}
      tabSize={2}
      fontSize={22}
      {...props}
    />
  );
};
