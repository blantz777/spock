// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Brian Lantz

import React from "react";
import hljs from "highlight.js";
import {
  PRESETS,
  DEFAULT_SETTINGS,
  formatUsage,
  isClusterProvider,
  presetBaseUrl,
} from "./providers.js";
import {
  STORAGE_KEYS,
  readJson,
  readString,
  writeJson,
  writeString,
} from "./storage.js";
import {
  appendPrompt,
  historyEntries,
  historyStep,
  sanitizeHistory,
} from "./promptHistory.js";
import { markdownToHtml } from "./markdown.js";
import { api } from "./paths.js";
import { S } from "./styles.js";
import { MAX_FILE_BYTES, formatSize, isText } from "./attachments.js";
import Sidebar from "./components/Sidebar.jsx";
import EmptyState from "./components/EmptyState.jsx";
import UserMessage from "./components/UserMessage.jsx";
import AssistantMessage from "./components/AssistantMessage.jsx";
import Composer from "./components/Composer.jsx";
import ModelMenu from "./components/ModelMenu.jsx";
import DeleteConfirm from "./components/DeleteConfirm.jsx";
import Settings from "./components/Settings.jsx";
import ProjectMenu from "./components/ProjectMenu.jsx";
import RepoPicker from "./components/RepoPicker.jsx";
import FileViewer from "./components/FileViewer.jsx";
import PullsDialog from "./components/PullsDialog.jsx";
import { closePullRequest } from "./pulls.js";
import ModelChange from "./components/ModelChange.jsx";
import { Speaker, wantsSpeech } from "./speech.js";
import { Dictation, dictationBlocker, joinWords } from "./dictation.js";
import {
  chatRequest,
  feedbackRequest,
  newRequestId,
  chunkDelta,
  completionText,
  conversationPath,
  fromRemoteConversations,
  httpErrorMessage,
  mergeConversations,
  modelsRequest,
  parseModelList,
  readSseStream,
  streamError,
  conversationBody,
  conversationModel,
  modelChange,
  REPOS_PATH,
  projectRef,
  repoFilesPath,
  repoFilePath,
  repoJson,
  applyRequest,
  TITLES_PATH,
  titleSource,
  titleFrom,
} from "./chatApi.js";

const MOBILE_BREAKPOINT = 820;

export default class App extends React.Component {
  static defaultProps = {
    systemPrompt: "",
    temperature: 0.7,
    enterToSend: true,
  };

  state = {
    conversations: [],
    activeId: null,
    input: "",
    draftImages: [],
    draftFiles: [],
    fileNotice: "",
    // Project workspaces: the project for a chat not started yet, and the two pickers.
    draftProject: null,
    viewingFile: null, // { path, content, blob? } shown read-only
    modelNotice: null, // { model, provider } a chat used on another provider
    projectMenu: null, // { repos, repo, branch, error } while open
    repoPicker: null, // { files, filter, loading, error } while open
    showPulls: false, // the git-agent pull requests dialog
    streaming: false,
    showSettings: false,
    settingsPrompt: false,
    showModelMenu: false,
    settings: { ...DEFAULT_SETTINGS },
    models: [],
    modelsLoading: false,
    modelsError: "",
    usage: null,
    isMobile: false,
    sidebarOpen: false,
    sidebarCollapsed: false,
    editingIndex: -1,
    editText: "",
    editingConvId: null,
    editingTitleText: "",
    pendingDelete: null,
    elapsed: 0,
    // The cluster router's chat URL from /api/config, used by the Cluster and Custom presets.
    clusterBaseUrl: null,
    // The sidebar's search: matches titles and the server's one-line summaries.
    searchQuery: "",
    // The answer being read aloud (cluster-build#19): "<chat id>:<message index>", or null.
    speakingKey: null,
    // Dictation (spock#13): listening, the phrase being heard (shown grey, not yet in the prompt),
    // and why it stopped or couldn't start.
    // False when the server says dictation is off (spock.stt.url blank): the 🎤 button is hidden.
    dictationEnabled: true,
    dictating: false,
    dictationPartial: "",
    dictationNotice: "",
    speechNotice: "",
  };

  speaker = this.props.speaker || new Speaker();
  dictation = this.props.dictation || new Dictation();

  msgRef = React.createRef();
  inputRef = React.createRef();
  fileRef = React.createRef();

  // Arrow-key prompt history: sent prompts oldest first, the list being browsed (fixed while
  // browsing), the entry being shown (-1 when not browsing), and what was in the composer before
  // browsing started.
  promptHistory = [];
  historyList = [];
  historyIndex = -1;
  historyDraft = "";

  // ---------------------------------------------------------------- lifecycle

  // The router's address comes from the Spock service (/api/config, from cluster.properties), so
  // the cluster presets follow the cluster file. With no saved settings yet, start on the cluster
  // router with model "auto" rather than on a cloud provider that needs a key.
  // Whether the server offers dictation at all (/api/stt/health: "enabled" is false when
  // spock.stt.url is blank). Anything else, even no answer, leaves the button where it was.
  loadDictationStatus() {
    return fetch(api("api/stt/health"))
      .then((res) => res.json())
      .then((body) => {
        if (body && body.enabled === false) this.setState({ dictationEnabled: false });
      })
      .catch(() => {
        /* no answer: keep the button */
      });
  }

  loadClusterConfig() {
    return fetch(api("api/config"))
      .then((res) => (res.ok ? res.json() : null))
      .then((cfg) => {
        if (!cfg || !cfg.chatBaseUrl) return;
        this.setState({ clusterBaseUrl: cfg.chatBaseUrl });
        if (!this.hasSavedSettings) {
          this.setState((st) => ({
            settings: {
              ...st.settings,
              provider: "ollama",
              baseUrl: cfg.chatBaseUrl,
              model: "auto",
            },
          }));
        }
      })
      .catch(() => {
        /* no Spock service (e.g. vite dev without it): keep the built-in presets */
      });
  }

  hasSavedSettings = false;

  componentDidMount() {
    const savedSettings = readJson(STORAGE_KEYS.settings);
    if (savedSettings && savedSettings.baseUrl) {
      this.hasSavedSettings = true;
      this.setState((st) => ({
        settings: { ...st.settings, ...savedSettings },
      }));
    }
    this.loadClusterConfig();
    this.loadDictationStatus();
    if (readString(STORAGE_KEYS.sidebarCollapsed) === "true") {
      this.setState({ sidebarCollapsed: true });
    }
    this.promptHistory = sanitizeHistory(readJson(STORAGE_KEYS.promptHistory));
    const savedConversations = readJson(STORAGE_KEYS.conversations);
    if (Array.isArray(savedConversations) && savedConversations.length) {
      this.setState({ conversations: savedConversations });
    }
    // Render from localStorage immediately (above), then reconcile with the backend once
    // reachable — the Spock service (/api/conversations) is the durable copy; localStorage is the
    // offline-friendly cache for instant first paint.
    this.loadConversationsRemote();
    this.handleResize();
    window.addEventListener("keydown", this.handleStopKey);
    window.addEventListener("resize", this.handleResize);
  }

  componentWillUnmount() {
    window.removeEventListener("resize", this.handleResize);
    window.removeEventListener("keydown", this.handleStopKey);
    clearInterval(this.tickTimer);
    if (this.controller) this.controller.abort();
    this.speaker.stop();
    this.dictation.cancel();
  }

  componentDidUpdate(prevProps, prevState) {
    const el = this.msgRef.current;
    if (el) {
      const shouldStick =
        this.state.streaming ||
        prevState.activeId !== this.state.activeId ||
        this.forceScroll;
      if (shouldStick) {
        el.scrollTop = el.scrollHeight;
        this.forceScroll = false;
      }
      el.querySelectorAll("pre code:not([data-hl])").forEach((block) => {
        try {
          hljs.highlightElement(block);
        } catch {
          /* unknown language — leave unhighlighted */
        }
        block.setAttribute("data-hl", "1");
      });
    }
    this.autoGrow();
  }

  handleResize = () => {
    const isMobile = window.innerWidth < MOBILE_BREAKPOINT;
    if (isMobile !== this.state.isMobile) this.setState({ isMobile });
  };

  autoGrow() {
    const t = this.inputRef.current;
    if (!t) return;
    t.style.height = "auto";
    t.style.height = `${Math.min(t.scrollHeight, 200)}px`;
  }

  // ------------------------------------------------------------------ helpers

  persistConversations = () =>
    writeJson(STORAGE_KEYS.conversations, this.state.conversations);

  persistSettings(settings) {
    writeJson(STORAGE_KEYS.settings, settings);
  }

  // -------------------------------------------------- backend conversation sync
  //
  // Same-origin relative paths, independent of settings.baseUrl (which points at whichever LLM
  // provider the client is configured to talk to for completions — unrelated to this router's own
  // storage for its own bundled chat client). Every call here is best-effort: a failure is logged
  // and swallowed rather than surfaced, since localStorage already holds a usable copy and a
  // personal LAN router is allowed to be occasionally unreachable without breaking the chat UI.

  async loadConversationsRemote() {
    try {
      const res = await fetch(api("api/conversations"));
      if (!res.ok) return;
      const remote = fromRemoteConversations(await res.json());
      if (!remote) return;
      // Merge into the current list (not the one at request time), so conversations that exist
      // only locally — including any started while this request was in flight — are kept.
      let localOnly = [];
      this.setState(
        (st) => {
          const conversations = mergeConversations(st.conversations, remote);
          const remoteIds = new Set(remote.map((r) => r.id));
          // Upload what the server doesn't have yet, except the one a reply is streaming into
          // (its finalize saves it).
          localOnly = conversations
            .filter(
              (c) =>
                !remoteIds.has(c.id) &&
                c.messages.length &&
                c.id !== this.streamingId,
            )
            .map((c) => c.id);
          return { conversations };
        },
        () => {
          this.persistConversations();
          localOnly.forEach((id) => this.syncConversationRemote(id));
        },
      );
    } catch {
      /* router unreachable — keep whatever localStorage already loaded */
    }
  }

  /** Saves one conversation (by id) to the server; a no-op if it no longer exists. */
  syncConversationRemote(id) {
    const conv = this.state.conversations.find((c) => c.id === id);
    if (!conv) return;
    fetch(conversationPath(conv.id), {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(conversationBody(conv)),
    }).catch(() => {
      /* best-effort */
    });
  }

  deleteConversationRemote(id) {
    fetch(conversationPath(id), { method: "DELETE" }).catch(() => {
      /* best-effort */
    });
  }

  renameConversationRemote(id, title) {
    fetch(conversationPath(id), {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title }),
    }).catch(() => {
      /* best-effort */
    });
  }

  activeConv() {
    return this.state.conversations.find((c) => c.id === this.state.activeId);
  }

  preset() {
    return PRESETS[this.state.settings.provider] || PRESETS.custom;
  }

  isConfigured() {
    const { baseUrl, model, apiKey } = this.state.settings;
    return !!baseUrl && !!model && (!this.preset().needsKey || !!apiKey);
  }

  renderMarkdown(content) {
    return (
      <div
        className="spock-md"
        dangerouslySetInnerHTML={{ __html: markdownToHtml(content) }}
      />
    );
  }

  // --------------------------------------------------------------- navigation

  newChat = () =>
    this.setState(
      { activeId: null, sidebarOpen: false, usage: null, modelNotice: null },
      this.focusComposer,
    );

  selectConv = (id) => {
    this.forceScroll = true;
    this.setState({ activeId: id, sidebarOpen: false }, () => {
      this.applyConversationModel();
      this.focusComposer();
    });
  };

  // ------------------------------------------------------------------ per-chat model

  /** The model and provider in use now, as a chat records them. */
  currentModelChoice() {
    const { model, provider } = this.state.settings;
    return { model, provider };
  }

  /**
   * Puts the opened chat's model back: on the same provider the header switches to it; on another
   * provider (whose URL and key would change) a notice offers the switch instead.
   */
  applyConversationModel() {
    const want = conversationModel(this.activeConv());
    const { settings } = this.state;
    if (
      !want ||
      (want.model === settings.model &&
        (!want.provider || want.provider === settings.provider))
    ) {
      this.setState({ modelNotice: null });
      return;
    }
    if (!want.provider || want.provider === settings.provider) {
      const next = { ...settings, model: want.model };
      this.setState({ settings: next, modelNotice: null });
      this.persistSettings(next);
      return;
    }
    this.setState({ modelNotice: want });
  }

  /** Remembers the current model on the active chat (when you pick one in it). */
  rememberModel() {
    const conv = this.activeConv();
    if (!conv) return;
    const modelChoice = this.currentModelChoice();
    this.setState(
      (st) => ({
        conversations: st.conversations.map((c) =>
          c.id === conv.id ? { ...c, modelChoice, updatedAt: Date.now() } : c,
        ),
      }),
      () => {
        this.persistConversations();
        this.syncConversationRemote(conv.id);
      },
    );
  }

  /**
   * Switches to the model a chat used on another provider: directly when that provider needs no
   * key (the cluster), else by opening Settings on it with the model filled in.
   */
  switchToNoticeModel = () => {
    const { model, provider } = this.state.modelNotice;
    const preset = PRESETS[provider];
    if (preset && !preset.needsKey) {
      const settings = {
        ...this.state.settings,
        provider,
        baseUrl:
          presetBaseUrl(provider, this.state.clusterBaseUrl) ||
          this.state.settings.baseUrl,
        model,
      };
      this.setState({ settings, modelNotice: null, models: [] });
      this.persistSettings(settings);
      return;
    }
    if (preset) this.setProvider(provider);
    this.setState((st) => ({
      settings: { ...st.settings, model },
      modelNotice: null,
      showSettings: true,
    }));
  };

  dismissModelNotice = () => this.setState({ modelNotice: null });

  /**
   * After switching conversations, puts the cursor back in the message box (the sidebar entries
   * aren't focusable, so a click otherwise leaves focus on the page and ↑/↓ scroll it) and ends
   * any history browsing, putting back what you had typed rather than leaving a recalled prompt
   * in the box. Focusing is skipped on phones, where it would pop up the keyboard.
   */
  focusComposer = () => {
    if (this.historyIndex !== -1) {
      this.historyIndex = -1;
      this.setState({ input: this.historyDraft }, () => this.autoGrow());
    }
    if (!this.state.isMobile) this.inputRef.current?.focus();
  };

  toggleSidebar = () => {
    if (this.state.isMobile) {
      this.setState((st) => ({ sidebarOpen: !st.sidebarOpen }));
      return;
    }
    this.setState((st) => {
      const collapsed = !st.sidebarCollapsed;
      writeString(STORAGE_KEYS.sidebarCollapsed, String(collapsed));
      return { sidebarCollapsed: collapsed };
    });
  };

  deleteConv = (id, title, e) => {
    e.stopPropagation();
    this.setState({ pendingDelete: { id, title } });
  };

  cancelDeleteConv = () => this.setState({ pendingDelete: null });

  confirmDeleteConv = () => {
    const pending = this.state.pendingDelete;
    if (!pending) return;
    const { id } = pending;
    // Deleting the conversation a reply is streaming into stops that request too.
    if (this.state.streaming && this.streamingId === id)
      this.controller?.abort();
    this.setState(
      (st) => ({
        conversations: st.conversations.filter((c) => c.id !== id),
        activeId: st.activeId === id ? null : st.activeId,
        pendingDelete: null,
      }),
      () => {
        this.persistConversations();
        this.deleteConversationRemote(id);
      },
    );
  };

  startRenameConv = (id, currentTitle, e) => {
    e.stopPropagation();
    this.setState({ editingConvId: id, editingTitleText: currentTitle || "" });
  };

  cancelRenameConv = () =>
    this.setState({ editingConvId: null, editingTitleText: "" });

  commitRenameConv = () => {
    const id = this.state.editingConvId;
    const title = this.state.editingTitleText.trim();
    const conv = this.state.conversations.find((c) => c.id === id);
    if (!id || !title || !conv || title === conv.title) {
      this.cancelRenameConv();
      return;
    }
    this.setState(
      (st) => ({
        conversations: st.conversations.map((c) =>
          c.id === id ? { ...c, title, updatedAt: Date.now() } : c,
        ),
        editingConvId: null,
        editingTitleText: "",
      }),
      () => {
        this.persistConversations();
        this.renameConversationRemote(id, title);
      },
    );
  };

  // ----------------------------------------------------------------- composer

  /** Whether a dialog or menu is open (Escape belongs to it then). */
  overlayOpen() {
    const st = this.state;
    return !!(
      st.showSettings ||
      st.showModelMenu ||
      st.projectMenu ||
      st.repoPicker ||
      st.viewingFile ||
      st.pendingDelete
    );
  }

  /**
   * While a reply streams, Escape or Ctrl+C stops it — Ctrl+C only when no text is selected, so
   * copying still works, and Escape only when no dialog or menu is open (it closes that first).
   */
  handleStopKey = (e) => {
    if (!this.state.streaming) return;
    const escape = e.key === "Escape" && !this.overlayOpen();
    const ctrlC =
      e.ctrlKey &&
      !e.metaKey &&
      (e.key === "c" || e.key === "C") &&
      !window.getSelection()?.toString();
    if (!escape && !ctrlC) return;
    e.preventDefault();
    this.stop();
  };

  handleKeyDown = (e) => {
    if (e.key === "Escape" && this.state.dictating) {
      e.preventDefault();
      this.toggleDictation();
      return;
    }
    if (e.key === "ArrowUp" || e.key === "ArrowDown" || e.key === "Escape") {
      this.handleHistoryKey(e);
      return;
    }
    if (e.key !== "Enter") return;
    const sendsOnEnter = this.props.enterToSend !== false;
    if (sendsOnEnter && !e.shiftKey) {
      e.preventDefault();
      this.send();
    } else if (!sendsOnEnter && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      this.send();
    }
  };

  /**
   * Up recalls the previous sent prompt, Down the next one and then the draft you were typing,
   * Escape goes back to the draft. Up only acts with the caret on the first line and Down on the
   * last, so the arrows still move around inside a multi-line prompt. A recalled prompt can be
   * edited before sending; editing it ends browsing.
   */
  handleHistoryKey = (e) => {
    if (
      e.shiftKey ||
      e.altKey ||
      e.metaKey ||
      e.ctrlKey ||
      e.nativeEvent.isComposing
    )
      return;
    const t = e.currentTarget;
    const browsing = this.historyIndex !== -1;
    if (!browsing)
      this.historyList = historyEntries(this.promptHistory, this.activeConv());
    const history = this.historyList;
    const next = historyStep({
      key: e.key,
      index: this.historyIndex,
      length: history.length,
      value: t.value,
      selectionStart: t.selectionStart,
      selectionEnd: t.selectionEnd,
    });
    if (next === null) return;
    // Only ↑ starts browsing; remember what was typed so ↓/Escape can put it back.
    if (!browsing) this.historyDraft = this.state.input;
    e.preventDefault();
    this.historyIndex = next;
    const input = next === -1 ? this.historyDraft : history[next];
    this.setState({ input }, () => {
      this.autoGrow();
      const el = this.inputRef.current;
      if (el) el.setSelectionRange(input.length, input.length);
    });
  };

  /** Adds a sent prompt to the arrow-key history (skipping an immediate repeat) and saves it. */
  recordPrompt(text) {
    this.historyIndex = -1;
    this.historyDraft = "";
    const updated = appendPrompt(this.promptHistory, text);
    if (!updated) return;
    this.promptHistory = updated;
    writeJson(STORAGE_KEYS.promptHistory, updated);
  }

  // Images are sent as image parts; anything else is read as text and sent as a fenced block.
  handleFiles = (e) => {
    this.setState({ fileNotice: "" });
    [...e.target.files].forEach((file) => {
      const reader = new FileReader();
      if (file.type.startsWith("image/")) {
        reader.onload = () =>
          this.setState((st) => ({
            draftImages: [
              ...st.draftImages,
              { name: file.name, url: reader.result },
            ],
          }));
        reader.readAsDataURL(file);
        return;
      }
      if (file.size > MAX_FILE_BYTES) {
        this.setState({
          fileNotice: `${file.name} is too large to attach (${formatSize(file.size)}; the limit is ${formatSize(MAX_FILE_BYTES)}).`,
        });
        return;
      }
      reader.onload = () => {
        const content = String(reader.result);
        if (!isText(content)) {
          this.setState({
            fileNotice: `${file.name} looks like a binary file, so it wasn't attached.`,
          });
          return;
        }
        this.setState((st) => ({
          draftFiles: [
            ...st.draftFiles.filter((f) => f.path !== file.name),
            { path: file.name, content },
          ],
        }));
      };
      reader.readAsText(file);
    });
    e.target.value = "";
  };

  removeDraftImage = (index) =>
    this.setState((st) => ({
      draftImages: st.draftImages.filter((_, i) => i !== index),
    }));

  /** A reply about to stream, recording the model and provider it was asked of. */
  pendingReply() {
    const { model, provider } = this.state.settings;
    const reply = {
      role: "assistant",
      content: "",
      pending: true,
      model,
      provider,
    };
    // The router ties feedback on the answer to this id (spock#12); other providers have no use.
    if (isClusterProvider(provider)) reply.requestId = newRequestId();
    return reply;
  }

  /**
   * Records a thumbs up or down (and a note) on an answer of the active chat, and sends it to the
   * router's feedback log. A failed send only logs: the vote is kept with the chat either way.
   */
  rateAnswer = (index, rating, note = "") => {
    const conv = this.activeConv();
    const m = conv?.messages[index];
    if (!m?.requestId) return;
    this.setState(
      (st) => ({
        conversations: st.conversations.map((c) => {
          if (c.id !== conv.id) return c;
          const messages = [...c.messages];
          messages[index] = {
            ...messages[index],
            feedback: rating,
            feedbackNote: note || undefined,
          };
          return { ...c, messages };
        }),
      }),
      () => {
        this.persistConversations();
        this.syncConversationRemote(conv.id);
      },
    );
    fetch(
      ...feedbackRequest(this.state.settings, m.requestId, rating, note),
    ).catch((err) => console.warn("Feedback not sent:", err.message));
  };

  /**
   * Reads an answer of the active chat aloud through the router (cluster-build#19), or stops it if
   * it is the one being read. Another answer being read stops first.
   */
  /**
   * Speaks the answer about to stream in (spock#14: its prompt asked for that) as its sentences
   * arrive. Called from the send, a user gesture, so audio is unlocked for the later playback.
   */
  speakLive(key) {
    this.speaker.unlock();
    this.liveText = "";
    const live = this.speaker.live(this.state.settings);
    this.live = live;
    this.setState({ speakingKey: key, speechNotice: "" });
    live.done
      .catch((err) => this.speechFailed(err))
      .finally(() => {
        if (this.live === live) this.live = null;
        this.setState((st) =>
          st.speakingKey === key ? { speakingKey: null } : null,
        );
      });
  }

  /**
   * The 🎤 button and Esc (spock#13): starts dictating into the prompt at the caret, or stops. A
   * finished phrase goes into the prompt; the phrase being heard shows grey above it.
   */
  toggleDictation = () => {
    if (this.state.dictating) {
      this.dictation.stop();
      return;
    }
    const blocker = dictationBlocker(window);
    if (blocker) {
      this.setState({ dictationNotice: blocker });
      return;
    }
    const box = this.inputRef.current;
    this.dictationAt = box ? box.selectionStart : this.state.input.length;
    this.setState({
      dictating: true,
      dictationPartial: "",
      dictationNotice: "",
    });
    this.dictation.start({
      onPartial: (text) => this.setState({ dictationPartial: text.trim() }),
      onFinal: (text) =>
        this.setState(
          (st) => {
            const at = Math.min(this.dictationAt, st.input.length);
            const words = joinWords(st.input.slice(0, at), text);
            this.dictationAt = at + words.length;
            return {
              input: st.input.slice(0, at) + words + st.input.slice(at),
              dictationPartial: "",
            };
          },
          () => this.autoGrow(),
        ),
      onError: (message) => this.setState({ dictationNotice: message }),
      onEnd: () => this.setState({ dictating: false, dictationPartial: "" }),
    });
    box?.focus();
  };

  /** Reading aloud failed part way: say so under the prompt (a phone shows no console). */
  speechFailed(err) {
    console.warn("Not spoken:", err.message);
    this.setState({ speechNotice: `Reading aloud stopped: ${err.message}` });
  }

  /** Stops any answer being read aloud: a new prompt does. */
  stopSpeaking() {
    this.live = null;
    this.speaker.stop();
    if (this.state.speakingKey) this.setState({ speakingKey: null });
  }

  speakAnswer = (index) => {
    const conv = this.activeConv();
    const m = conv?.messages[index];
    if (!m?.content) return;
    const key = `${conv.id}:${index}`;
    if (this.state.speakingKey === key) {
      this.stopSpeaking();
      return;
    }
    // The tap is a gesture: unlock audio for the pieces played after it (Safari, iOS).
    this.speaker.unlock();
    this.setState({ speakingKey: key, speechNotice: "" });
    this.speaker
      .speak(this.state.settings, m.content)
      .catch((err) => this.speechFailed(err))
      .finally(() =>
        this.setState((st) =>
          st.speakingKey === key ? { speakingKey: null } : null,
        ),
      );
  };

  // ---------------------------------------------------------------- projects

  /** The project of the active chat, or the one chosen for a chat not started yet. */
  currentProject() {
    const conv = this.activeConv();
    return conv ? conv.project || null : this.state.draftProject;
  }

  openProjectMenu = async () => {
    const project = this.currentProject();
    this.setState({
      projectMenu: {
        repos: null,
        repo: project?.repo || "",
        branch: project?.branch || "master",
        error: "",
      },
    });
    try {
      const { repos } = await repoJson(await fetch(REPOS_PATH));
      this.setState(
        (st) => st.projectMenu && { projectMenu: { ...st.projectMenu, repos } },
      );
    } catch (err) {
      this.setState(
        (st) =>
          st.projectMenu && {
            projectMenu: { ...st.projectMenu, repos: [], error: err.message },
          },
      );
    }
  };

  closeProjectMenu = () => this.setState({ projectMenu: null });

  setProjectField = (key) => (e) =>
    this.setState((st) => ({
      projectMenu: { ...st.projectMenu, [key]: e.target.value },
    }));

  /** Applies the menu's repo and branch (or none) to the active chat, or to the next new one. */
  applyProject = (clear = false) => {
    const { repo, branch } = this.state.projectMenu;
    const project =
      clear || !repo ? null : { repo, branch: branch.trim() || "master" };
    const conv = this.activeConv();
    if (!conv) {
      this.setState({ draftProject: project, projectMenu: null });
      return;
    }
    this.setState(
      (st) => ({
        conversations: st.conversations.map((c) =>
          c.id === conv.id ? { ...c, project, updatedAt: Date.now() } : c,
        ),
        projectMenu: null,
      }),
      () => {
        this.persistConversations();
        this.syncConversationRemote(conv.id);
      },
    );
  };

  openRepoPicker = async () => {
    const project = this.currentProject();
    if (!project) return;
    this.setState({
      repoPicker: { files: [], filter: "", loading: true, error: "" },
    });
    try {
      const { files, truncated } = await repoJson(
        await fetch(repoFilesPath(project)),
      );
      this.setState(
        (st) =>
          st.repoPicker && {
            repoPicker: { ...st.repoPicker, files, truncated, loading: false },
          },
      );
    } catch (err) {
      this.setState(
        (st) =>
          st.repoPicker && {
            repoPicker: {
              ...st.repoPicker,
              loading: false,
              error: err.message,
            },
          },
      );
    }
  };

  closeRepoPicker = () => this.setState({ repoPicker: null });

  setRepoFilter = (e) =>
    this.setState((st) => ({
      repoPicker: { ...st.repoPicker, filter: e.target.value, error: "" },
    }));

  /** Reads a file of the project's branch and attaches it, keeping its blob id for an apply. */
  attachRepoFile = async (path) => {
    const project = this.currentProject();
    this.setState((st) => ({
      repoPicker: { ...st.repoPicker, loading: true, error: "" },
    }));
    try {
      const { content, blob } = await repoJson(
        await fetch(repoFilePath(project, path)),
      );
      this.setState((st) => ({
        draftFiles: [
          ...st.draftFiles.filter((f) => f.path !== path),
          { path, content, blob },
        ],
        repoPicker: null,
      }));
    } catch (err) {
      this.setState((st) => ({
        repoPicker: { ...st.repoPicker, loading: false, error: err.message },
      }));
    }
  };

  /**
   * Commits an answer's changed files to a new proposal branch of the chat's project. Resolves to
   * git-agent's answer ({branch, commit, build, …}); rejects with its error (a conflict included).
   */
  applyChanges = async (files) => {
    const conv = this.activeConv();
    const message = `Apply change from Spock: ${conv?.title || "chat"}`.slice(
      0,
      120,
    );
    return repoJson(
      await fetch(...applyRequest(this.currentProject(), files, message)),
    );
  };

  /** Closes the pull request an apply opened, unmerged. Resolves to {closed}; rejects on error. */
  closePull = async (number) =>
    repoJson(
      await fetch(...closePullRequest(this.currentProject().repo, number)),
    );

  viewFile = (file) => this.setState({ viewingFile: file });

  closeFileViewer = () => this.setState({ viewingFile: null });

  removeDraftFile = (index) =>
    this.setState((st) => ({
      draftFiles: st.draftFiles.filter((_, i) => i !== index),
    }));

  useSuggestion = (text) =>
    this.setState({ input: text }, () => {
      this.inputRef.current?.focus();
      this.autoGrow();
    });

  // ---------------------------------------------------------------- streaming

  /** The 🔊 send button: sends, and reads the answer aloud as it arrives. */
  sendSpoken = () => this.send({ speak: true });

  /**
   * Sends the prompt. {@code speak} (the speak-and-send button) reads the answer aloud as it
   * streams in, as a prompt asking for that ("read it to me") does; a click event is ignored.
   */
  send = (options) => {
    const speak = options?.speak === true;
    const text = this.state.input.trim();
    const { draftImages, draftFiles } = this.state;
    if (
      (!text && draftImages.length === 0 && draftFiles.length === 0) ||
      this.state.streaming
    ) {
      return;
    }

    // Not connected yet — collect provider details, then resume this send.
    if (!this.isConfigured()) {
      this.setState({ showSettings: true, settingsPrompt: true });
      return;
    }

    this.recordPrompt(text);
    this.stopSpeaking();
    // Sending takes the prompt as it is now; words still being recognized are dropped.
    if (this.state.dictating) this.dictation.cancel();
    const existing = this.activeConv();
    const conv = existing || {
      id: `c${Date.now()}`,
      title: "",
      messages: [],
      ...(this.state.draftProject ? { project: this.state.draftProject } : {}),
    };
    const nextConv = {
      ...conv,
      // A first message titles the chat; without text, the first file's name or "Image".
      title:
        conv.messages.length === 0
          ? (text || draftFiles[0]?.path || "Image").slice(0, 44)
          : conv.title,
      updatedAt: Date.now(),
      modelChoice: this.currentModelChoice(),
      messages: [
        ...conv.messages,
        {
          role: "user",
          content: text,
          images: draftImages.map((i) => i.url),
          files: draftFiles,
        },
        this.pendingReply(),
      ],
    };

    this.forceScroll = true;
    if (
      (speak || wantsSpeech(text)) &&
      isClusterProvider(this.state.settings.provider)
    ) {
      this.speakLive(`${conv.id}:${nextConv.messages.length - 1}`);
    }
    this.setState(
      (st) => ({
        conversations: [
          nextConv,
          ...st.conversations.filter((c) => c.id !== conv.id),
        ],
        activeId: conv.id,
        input: "",
        draftImages: [],
        draftFiles: [],
        fileNotice: "",
        draftProject: null,
        streaming: true,
        usage: null,
      }),
      () => {
        this.autoGrow();
        this.stream();
      },
    );
  };

  async stream() {
    const conv = this.activeConv();
    if (!conv) {
      this.finalize();
      return;
    }

    const { settings } = this.state;
    this.streamStart = Date.now();
    clearInterval(this.tickTimer);
    this.tickTimer = setInterval(
      () => this.setState({ elapsed: Date.now() - this.streamStart }),
      100,
    );
    this.setState({ elapsed: 0 });

    this.controller = new AbortController();
    this.streamingId = conv.id;
    let streamFailure = null;

    try {
      const res = await fetch(
        ...chatRequest({
          settings,
          conv,
          systemPrompt: this.props.systemPrompt,
          temperature: this.props.temperature,
          signal: this.controller.signal,
          requestId: conv.messages[conv.messages.length - 1]?.requestId,
        }),
      );

      if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw new Error(httpErrorMessage(res.status, res.statusText, body));
      }

      // Providers that ignore `stream: true` still return a normal completion.
      if (!res.body) {
        this.appendDelta(completionText(await res.json()));
        this.finalize();
        return;
      }

      await readSseStream(res.body, (json) => {
        const failure = streamError(json);
        if (failure) streamFailure = failure;
        const delta = chunkDelta(json);
        if (delta) this.appendDelta(delta);
        if (json.usage) this.setState({ usage: json.usage });
      });
      if (streamFailure) throw new Error(streamFailure);
      this.finalize();
    } catch (err) {
      // The provider's own error (sent in the stream) explains more than the browser's
      // "Load failed" / "network error" when the connection drops right after it.
      if (err.name !== "AbortError") {
        this.appendDelta(
          `\n\n**⚠ Request failed.** ${streamFailure || err.message}`,
        );
      }
      this.finalize();
    }
  }

  /** Mutate the trailing assistant message of the conversation being streamed into. */
  updateLastMessage(fn) {
    // The streaming conversation, which may no longer be the selected one.
    const id = this.streamingId;
    this.setState((st) => ({
      conversations: st.conversations.map((c) => {
        if (c.id !== id) return c;
        const messages = [...c.messages];
        const last = messages[messages.length - 1];
        if (last) messages[messages.length - 1] = fn(last);
        return { ...c, messages };
      }),
    }));
  }

  appendDelta(text) {
    this.updateLastMessage((last) => ({
      ...last,
      content: last.content + text,
    }));
    if (this.live) {
      this.liveText += text;
      this.live.push(this.liveText);
    }
  }

  finalize() {
    // The streaming conversation, which may no longer be the selected one.
    const id = this.streamingId;
    if (this.live) {
      this.live.end(this.liveText);
      this.live = null;
    }
    clearInterval(this.tickTimer);
    this.tickTimer = null;
    const duration = this.streamStart
      ? (Date.now() - this.streamStart) / 1000
      : null;

    this.setState(
      (st) => ({
        streaming: false,
        elapsed: 0,
        conversations: st.conversations.map((c) => {
          if (c.id !== id) return c;
          const messages = [...c.messages];
          const last = messages[messages.length - 1];
          if (last) {
            messages[messages.length - 1] = {
              ...last,
              pending: false,
              duration: last.content ? duration : null,
            };
          }
          return { ...c, messages, updatedAt: Date.now() };
        }),
      }),
      () => {
        this.persistConversations();
        this.syncConversationRemote(id);
        this.requestTitle(id);
      },
    );

    this.streamStart = null;
    this.controller = null;
    this.streamingId = null;
  }

  /**
   * After a conversation's first reply, asks Spock's server for a short title (the router's
   * on-device Apple model) and uses it in place of the first message's 44 characters — unless the
   * title changed meanwhile (a rename) or is being edited. Best-effort: no title keeps the old one.
   */
  requestTitle(id) {
    const conv = this.state.conversations.find((c) => c.id === id);
    const text = titleSource(conv);
    if (!text) return;
    const autoTitle = conv.title;
    fetch(TITLES_PATH, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    })
      .then((res) => (res.ok && res.status !== 204 ? res.json() : null))
      .then((json) => {
        const title = titleFrom(json);
        if (!title) return;
        let applied = false;
        this.setState(
          (st) => ({
            conversations: st.conversations.map((c) => {
              if (
                c.id !== id ||
                c.title !== autoTitle ||
                st.editingConvId === id
              )
                return c;
              applied = true;
              return { ...c, title };
            }),
          }),
          () => {
            if (!applied) return;
            this.persistConversations();
            this.renameConversationRemote(id, title);
          },
        );
      })
      .catch(() => {
        /* no title: keep the first message's */
      });
  }

  stop = () => this.controller?.abort();

  regenerate = () => {
    const conv = this.activeConv();
    if (this.state.streaming || !conv) return;
    let messages = [...conv.messages];
    if (messages.at(-1)?.role === "assistant") messages = messages.slice(0, -1);
    messages.push(this.pendingReply());

    this.forceScroll = true;
    this.setState(
      (st) => ({
        conversations: st.conversations.map((c) =>
          c.id === conv.id
            ? { ...c, messages, modelChoice: this.currentModelChoice() }
            : c,
        ),
        streaming: true,
        usage: null,
      }),
      () => this.stream(),
    );
  };

  saveEdit = (index) => {
    const conv = this.activeConv();
    const text = this.state.editText.trim();
    if (this.state.streaming || !text || !conv) return;

    const previous = conv.messages[index];
    const messages = [
      ...conv.messages.slice(0, index),
      {
        role: "user",
        content: text,
        images: previous?.images || [],
        files: previous?.files || [],
      },
      this.pendingReply(),
    ];

    this.forceScroll = true;
    this.setState(
      (st) => ({
        conversations: st.conversations.map((c) =>
          c.id === conv.id
            ? { ...c, messages, modelChoice: this.currentModelChoice() }
            : c,
        ),
        editingIndex: -1,
        editText: "",
        streaming: true,
        usage: null,
      }),
      () => this.stream(),
    );
  };

  // --------------------------------------------------------- settings & model

  setProvider = (key) => {
    const preset = PRESETS[key];
    this.setState((st) => ({
      settings: {
        ...st.settings,
        provider: key,
        baseUrl: presetBaseUrl(key, st.clusterBaseUrl) || st.settings.baseUrl,
        model: preset.model || st.settings.model,
      },
      models: [],
    }));
  };

  setField = (key) => (e) =>
    this.setState((st) => ({
      settings: { ...st.settings, [key]: e.target.value },
    }));

  saveSettings = () => {
    this.persistSettings(this.state.settings);
    const resume = this.state.settingsPrompt && this.isConfigured();
    this.setState(
      { showSettings: false, settingsPrompt: false, modelNotice: null },
      () => {
        this.rememberModel();
        if (resume) this.send();
      },
    );
  };

  toggleModelMenu = () => {
    const open = !this.state.showModelMenu;
    this.setState({ showModelMenu: open });
    if (open && this.state.models.length === 0) this.loadModels();
  };

  loadModels = async () => {
    const { settings } = this.state;
    if (!settings.baseUrl) return;
    this.setState({ modelsLoading: true, modelsError: "" });
    try {
      const res = await fetch(...modelsRequest(settings));
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const models = parseModelList(await res.json());
      this.setState({
        models,
        modelsLoading: false,
        modelsError: models.length ? "" : "No models returned.",
      });
    } catch {
      this.setState({
        models: [],
        modelsLoading: false,
        modelsError: "Could not reach provider.",
      });
    }
  };

  chooseModel = (model) => {
    const settings = { ...this.state.settings, model };
    this.setState({ settings, showModelMenu: false, modelNotice: null }, () =>
      this.rememberModel(),
    );
    this.persistSettings(settings);
  };

  // ------------------------------------------------------------------ renders

  render() {
    const {
      isMobile,
      sidebarOpen,
      sidebarCollapsed,
      showSettings,
      showModelMenu,
      settings,
      usage,
    } = this.state;
    const conv = this.activeConv();
    const messages = conv ? conv.messages : [];
    const project = this.currentProject();
    const usageText = formatUsage(usage);
    const showSidebar = isMobile ? sidebarOpen : !sidebarCollapsed;

    return (
      <div style={S.shell}>
        {isMobile && sidebarOpen && (
          <div
            onClick={() => this.setState({ sidebarOpen: false })}
            style={{
              position: "fixed",
              inset: 0,
              background: "rgba(42,37,33,0.32)",
              zIndex: 35,
            }}
          />
        )}

        {showSidebar && <Sidebar app={this} />}

        <main
          style={{
            flex: "1 1 auto",
            minWidth: 0,
            height: "100%",
            display: "flex",
            flexDirection: "column",
            position: "relative",
          }}
        >
          <header style={S.header}>
            <button
              onClick={this.toggleSidebar}
              title={showSidebar ? "Hide sidebar" : "Show sidebar"}
              style={{
                border: "none",
                background: "none",
                fontSize: 19,
                color: "#4a443d",
                padding: "2px 4px",
                lineHeight: 1,
              }}
            >
              ☰
            </button>
            <button
              className="sp-model-btn"
              onClick={this.toggleModelMenu}
              style={S.modelBtn}
            >
              <span
                style={{
                  width: 6,
                  height: 6,
                  borderRadius: "50%",
                  background: "#bd5d3a",
                }}
              />
              {settings.model || "Select model"}
              <span style={{ color: "#8a8175", fontSize: 11 }}>▾</span>
            </button>
            <button
              className="sp-project-btn"
              onClick={this.openProjectMenu}
              title="Project: a repo and branch to work in"
              style={S.projectBtn}
            >
              {project ? projectRef(project) : "No project"}
            </button>
            <div style={{ flex: 1 }} />
            {!!usageText && (
              <span style={{ ...S.mono, fontSize: 11.5, color: "#8a8175" }}>
                {usageText}
              </span>
            )}
          </header>

          <div
            ref={this.msgRef}
            className="spock-scroll"
            style={{ flex: 1, overflowY: "auto", overflowX: "hidden" }}
          >
            {messages.length === 0 ? (
              <EmptyState app={this} />
            ) : (
              <div
                style={{
                  ...S.messageColumn,
                  maxWidth: isMobile ? "100%" : "78%",
                }}
              >
                {messages.map((m, i) => {
                  const change =
                    m.role === "assistant" ? modelChange(messages, i) : null;
                  return (
                    <div key={i} className="sp-fade">
                      {change && (
                        <ModelChange from={change.from} to={change.to} />
                      )}
                      {m.role === "user" ? (
                        <UserMessage app={this} m={m} index={i} />
                      ) : (
                        <AssistantMessage
                          app={this}
                          m={m}
                          index={i}
                          isLast={i === messages.length - 1}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {<Composer app={this} />}
        </main>

        <input
          ref={this.fileRef}
          type="file"
          multiple
          onChange={this.handleFiles}
          style={{ display: "none" }}
        />

        {showModelMenu && <ModelMenu app={this} />}
        {this.state.projectMenu && <ProjectMenu app={this} />}
        {this.state.repoPicker && <RepoPicker app={this} />}
        {this.state.viewingFile && (
          <FileViewer
            file={this.state.viewingFile}
            onClose={this.closeFileViewer}
          />
        )}
        {this.state.showPulls && (
          <PullsDialog onClose={() => this.setState({ showPulls: false })} />
        )}
        {showSettings && <Settings app={this} />}
        {this.state.pendingDelete && <DeleteConfirm app={this} />}
      </div>
    );
  }
}
