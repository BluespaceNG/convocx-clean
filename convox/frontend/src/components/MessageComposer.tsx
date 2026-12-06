import React, { useState, useRef } from 'react';
import type { OutboundAttachmentInput } from '../api/types';

const MAX_FILES = 3;
const MAX_FILE_SIZE = 4 * 1024 * 1024; // 4 MB decoded per file

interface PendingFile {
  file: File;
  previewUrl: string | null;
}

interface Props {
  onSend: (body: string, attachments?: OutboundAttachmentInput[]) => Promise<unknown>;
  disabled?: boolean;
  onDraftChange?: (hasDraft: boolean) => void;
  onAttach?: () => void;
  onEmoji?: () => void;
  onCanned?: () => void;
  /** Show the voice-note recorder (e.g. WhatsApp conversations). */
  allowVoiceNotes?: boolean;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? '');
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error(`Could not read file ${file.name}`));
    reader.readAsDataURL(file);
  });
}

export function MessageComposer({ onSend, disabled, onDraftChange, onAttach, onEmoji, onCanned, allowVoiceNotes }: Props) {
  const [body, setBody] = useState('');
  const [pendingFiles, setPendingFiles] = useState<PendingFile[]>([]);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);

  const hasContent = body.trim().length > 0 || pendingFiles.length > 0;

  const handleBodyChange = (value: string) => {
    setBody(value);
    onDraftChange?.(value.trim().length > 0 || pendingFiles.length > 0);
  };

  const addFiles = (files: FileList | File[]) => {
    setSendError(null);
    const incoming = Array.from(files);
    const accepted: PendingFile[] = [];
    for (const file of incoming) {
      if (pendingFiles.length + accepted.length >= MAX_FILES) {
        setSendError(`You can attach up to ${MAX_FILES} files per message.`);
        break;
      }
      if (file.size > MAX_FILE_SIZE) {
        setSendError(`"${file.name}" is too large. Maximum file size is ${formatFileSize(MAX_FILE_SIZE)}.`);
        continue;
      }
      accepted.push({
        file,
        previewUrl: file.type.startsWith('image/') ? URL.createObjectURL(file) : null,
      });
    }
    if (accepted.length > 0) {
      setPendingFiles((prev) => [...prev, ...accepted]);
      onDraftChange?.(true);
    }
  };

  const removeFile = (index: number) => {
    setPendingFiles((prev) => {
      const next = prev.filter((_, i) => i !== index);
      const removed = prev[index];
      if (removed?.previewUrl) URL.revokeObjectURL(removed.previewUrl);
      onDraftChange?.(body.trim().length > 0 || next.length > 0);
      return next;
    });
  };

  const clearFiles = () => {
    setPendingFiles((prev) => {
      for (const p of prev) {
        if (p.previewUrl) URL.revokeObjectURL(p.previewUrl);
      }
      return [];
    });
  };

  const handleAttachClick = () => {
    if (onAttach) {
      onAttach();
      return;
    }
    fileInputRef.current?.click();
  };

  const startRecording = async () => {
    setSendError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
        const ext = blob.type.includes('ogg') ? 'ogg' : blob.type.includes('mp4') ? 'm4a' : 'webm';
        const file = new File([blob], `voice-note.${ext}`, { type: blob.type });
        addFiles([file]);
        setRecording(false);
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setRecording(true);
    } catch {
      setSendError('Microphone access was denied. Allow microphone access to record a voice note.');
      setRecording(false);
    }
  };

  const stopRecording = () => {
    mediaRecorderRef.current?.stop();
  };

  const handleSend = async () => {
    const trimmed = body.trim();
    if ((!trimmed && pendingFiles.length === 0) || sending || disabled) return;

    setSending(true);
    setSendError(null);
    try {
      let attachments: OutboundAttachmentInput[] | undefined;
      if (pendingFiles.length > 0) {
        attachments = await Promise.all(
          pendingFiles.map(async ({ file }) => ({
            filename: file.name,
            contentType: file.type || 'application/octet-stream',
            dataBase64: await readFileAsBase64(file),
          })),
        );
      }
      if (attachments?.length) {
        await onSend(trimmed, attachments);
      } else {
        await onSend(trimmed);
      }
      setBody('');
      clearFiles();
      onDraftChange?.(false);
      inputRef.current?.focus();
    } catch (err: any) {
      setSendError(err.message || 'Failed to send message. Please try again.');
    } finally {
      setSending(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  return (
    <div>
      {sendError && (
        <div style={{
          padding: 'var(--space-2) var(--space-4)',
          fontSize: 'var(--text-xs)',
          color: 'var(--status-danger-fg)',
          background: 'var(--bg-surface)',
          borderTop: '1px solid var(--border-default)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 'var(--space-2)',
        }}>
          <span>{sendError}</span>
          <button
            onClick={() => setSendError(null)}
            aria-label="Dismiss error"
            style={{
              background: 'none',
              border: 'none',
              color: 'var(--status-danger-fg)',
              cursor: 'pointer',
              fontSize: 'var(--text-sm)',
              padding: 0,
              lineHeight: 1,
            }}
          >
            Dismiss
          </button>
        </div>
      )}
      {pendingFiles.length > 0 && (
        <div className="composer-attachments" aria-label="Pending attachments">
          {pendingFiles.map((p, i) => (
            <div className="attachment-chip" key={`${p.file.name}-${i}`}>
              {p.previewUrl ? (
                <img className="attachment-chip-thumb" src={p.previewUrl} alt="" />
              ) : (
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/>
                </svg>
              )}
              <span className="attachment-chip-name">{p.file.name}</span>
              <span className="attachment-chip-size">{formatFileSize(p.file.size)}</span>
              <button
                type="button"
                className="attachment-chip-remove"
                aria-label={`Remove ${p.file.name}`}
                onClick={() => removeFile(i)}
              >
                ×
              </button>
            </div>
          ))}
        </div>
      )}
      <div className="composer">
        <div className="composer-actions">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept="image/*,audio/*,video/*"
            style={{ display: 'none' }}
            aria-hidden="true"
            tabIndex={-1}
            onChange={(e) => {
              if (e.target.files?.length) addFiles(e.target.files);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            className="composer-btn"
            aria-label="Attach file"
            onClick={handleAttachClick}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/>
            </svg>
          </button>
          {allowVoiceNotes && (
            <button
              type="button"
              className={`composer-btn${recording ? ' recording' : ''}`}
              aria-label={recording ? 'Stop recording' : 'Record voice note'}
              aria-pressed={recording}
              onClick={recording ? stopRecording : startRecording}
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill={recording ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="23"/><line x1="8" y1="23" x2="16" y2="23"/>
              </svg>
            </button>
          )}
          <button
            type="button"
            className="composer-btn"
            aria-label="Insert emoji"
            onClick={onEmoji ?? (() => console.log('emoji: not implemented'))}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="10"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><line x1="9" y1="9" x2="9.01" y2="9"/><line x1="15" y1="9" x2="15.01" y2="9"/>
            </svg>
          </button>
          <button
            type="button"
            className="composer-btn"
            aria-label="Canned responses"
            onClick={onCanned ?? (() => console.log('canned responses: not implemented'))}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/>
            </svg>
          </button>
        </div>
        <textarea
          ref={inputRef}
          className="composer-input"
          value={body}
          onChange={(e) => handleBodyChange(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={recording ? 'Recording voice note...' : 'Type a message... (Enter to send, Shift+Enter for new line)'}
          rows={1}
          disabled={disabled || recording}
          aria-label="Message body"
          style={{ resize: 'none', height: 'auto', minHeight: 40, maxHeight: 120, paddingTop: 10, paddingBottom: 10 }}
        />
        <button
          className="send-btn"
          onClick={handleSend}
          disabled={disabled || !hasContent || sending}
          aria-label="Send message"
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/>
          </svg>
        </button>
      </div>
    </div>
  );
}
