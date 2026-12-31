// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Brian Lantz

import React from "react";
import { S } from "../styles.js";
import FileChips from "./FileChips.jsx";
import ModelNotice from "./ModelNotice.jsx";
import {
  CONTEXT_WARN_CHARS,
  attachedChars,
  formatSize,
} from "../attachments.js";
import { isClusterProvider } from "../providers.js";

/** Extracted from App: renders with the App instance's state and handlers. */
export default function Composer({ app }) {
  const { input, draftImages, draftFiles, fileNotice, streaming, isMobile } =
    app.state;
  const canSend =
    !!input.trim() || draftImages.length > 0 || draftFiles.length > 0;
  const fileChars = attachedChars(draftFiles);

  return (
    <div
      style={{
        padding: "8px 26px 20px",
        background: "linear-gradient(to top, #f4efe6 62%, rgba(244,239,230,0))",
      }}
    >
      <div style={{ maxWidth: isMobile ? "100%" : "78%", margin: "0 auto" }}>
        {draftImages.length > 0 && (
          <div
            style={{
              display: "flex",
              gap: 8,
              flexWrap: "wrap",
              marginBottom: 9,
            }}
          >
            {draftImages.map((img, i) => (
              <div key={i} style={{ position: "relative" }}>
                <img
                  src={img.url}
                  alt=""
                  style={{
                    width: 58,
                    height: 58,
                    objectFit: "cover",
                    borderRadius: 9,
                    border: "1px solid #ece3d3",
                  }}
                />
                <button
                  onClick={() => app.removeDraftImage(i)}
                  style={{
                    position: "absolute",
                    top: -6,
                    right: -6,
                    width: 19,
                    height: 19,
                    borderRadius: "50%",
                    border: "none",
                    background: "#2a2521",
                    color: "#fff",
                    fontSize: 12,
                    lineHeight: 1,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}

        {!!app.state.modelNotice && <ModelNotice app={app} />}
        {draftFiles.length > 0 && (
          <div style={{ marginBottom: 9 }}>
            <FileChips
              files={draftFiles}
              onRemove={app.removeDraftFile}
              onView={app.viewFile}
            />
          </div>
        )}
        {fileChars > CONTEXT_WARN_CHARS && (
          <div role="status" style={S.composerNote}>
            Attached files total {formatSize(fileChars)}, more than the model
            can likely read at once. Attach fewer or smaller files.
          </div>
        )}
        {!!fileNotice && (
          <div role="status" style={S.composerNote}>
            {fileNotice}
          </div>
        )}
        {!!app.state.dictationNotice && (
          <div role="status" style={S.composerNote}>
            {app.state.dictationNotice}
          </div>
        )}
        {!!app.state.speechNotice && (
          <div role="status" style={S.composerNote}>
            {app.state.speechNotice}
          </div>
        )}
        {app.state.dictating && (
          <div
            aria-live="polite"
            style={{ ...S.composerNote, color: "#a59a8a", fontStyle: "italic" }}
          >
            🎤 {app.state.dictationPartial || "Listening…"}
          </div>
        )}

        <div style={S.composerBar}>
          <button
            className="sp-attach"
            title="Attach image or file"
            onClick={() => app.fileRef.current?.click()}
            style={{
              width: 34,
              height: 34,
              flex: "0 0 auto",
              border: "none",
              background: "none",
              borderRadius: 9,
              fontSize: 21,
              color: "#8a8175",
              lineHeight: 1,
              alignSelf: "flex-end",
            }}
          >
            +
          </button>
          {!!app.currentProject() && (
            <button
              className="sp-attach"
              title="Add file from repo"
              onClick={app.openRepoPicker}
              style={{
                height: 34,
                flex: "0 0 auto",
                border: "none",
                background: "none",
                borderRadius: 9,
                fontSize: 12.5,
                color: "#8a8175",
                alignSelf: "flex-end",
                padding: "0 6px",
              }}
            >
              Repo file
            </button>
          )}

          <textarea
            ref={app.inputRef}
            value={input}
            onChange={(e) => {
              app.historyIndex = -1;
              app.setState({ input: e.target.value });
            }}
            onKeyDown={app.handleKeyDown}
            placeholder={
              app.isConfigured()
                ? "Ask Spock…"
                : "Configure a provider in Settings to begin…"
            }
            rows={1}
            style={S.textarea}
          />

          {app.state.dictationEnabled !== false && (
          <button
            className="sp-attach"
            aria-label={app.state.dictating ? "Stop dictation" : "Dictate"}
            aria-pressed={app.state.dictating}
            title={
              app.state.dictating
                ? "Stop dictation (Esc)"
                : "Dictate (press again to stop)"
            }
            onClick={app.toggleDictation}
            style={{
              width: 34,
              height: 34,
              flex: "0 0 auto",
              border: "none",
              borderRadius: 9,
              fontSize: 17,
              lineHeight: 1,
              alignSelf: "flex-end",
              background: app.state.dictating ? "#bd5d3a" : "none",
              filter: app.state.dictating ? "none" : "grayscale(1)",
            }}
          >
            🎤
          </button>
          )}

          {streaming ? (
            <button
              title="Stop (Esc or Ctrl+C)"
              onClick={app.stop}
              style={{
                width: 36,
                height: 36,
                flex: "0 0 auto",
                border: "none",
                background: "#2a2521",
                borderRadius: 11,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                alignSelf: "flex-end",
              }}
            >
              <span
                style={{
                  width: 11,
                  height: 11,
                  background: "#f4efe6",
                  borderRadius: 2,
                }}
              />
            </button>
          ) : (
            <>
              {isClusterProvider(app.state.settings.provider) && (
                <button
                  title="Send and read the answer aloud"
                  aria-label="Send and read aloud"
                  onClick={app.sendSpoken}
                  style={{
                    width: 36,
                    height: 36,
                    flex: "0 0 auto",
                    border: canSend
                      ? "1.5px solid #bd5d3a"
                      : "1.5px solid #d8cbb4",
                    borderRadius: 11,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    alignSelf: "flex-end",
                    background: "transparent",
                    cursor: canSend ? "pointer" : "default",
                    transition: "border-color .15s",
                  }}
                >
                  <span style={{ fontSize: 16, lineHeight: 1 }}>🔊</span>
                </button>
              )}
                <button
                  title="Send"
                  onClick={app.send}
                  style={{
                    width: 36,
                    height: 36,
                    flex: "0 0 auto",
                    border: "none",
                    borderRadius: 11,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    alignSelf: "flex-end",
                    transition: "background .15s, transform .15s",
                    background: canSend ? "#bd5d3a" : "#d8cbb4",
                    cursor: canSend ? "pointer" : "default",
                  }}
                >
                  <span style={{ fontSize: 17, lineHeight: 1, color: "#fff" }}>
                    ↑
                  </span>
                </button>
            </>
          )}
        </div>

        <div
          style={{
            textAlign: "center",
            marginTop: 9,
            fontSize: 11,
            color: "#8a8175",
          }}
        >
          Spock can make mistakes. Verify important information.
        </div>
      </div>
    </div>
  );
}
