// Bonus AI assistant page: simple ChatGPT-style typed chat with multi-turn history and
// Gemini-powered tool calling over the remote MCP server. Voice/microphone input was
// intentionally removed to keep the site simple; the Gemini key stays server-side only.
import { useEffect, useRef, useState } from 'react';
import { runAgent } from '../api.js';
import { useAuth } from '../auth.jsx';
import { ErrorAlert } from '../components/Feedback.jsx';

const SUGGESTIONS = [
  'Create a FOUND report for "Blue backpack" in category Bags & Wallets, found at Main Library, contact phone 01012345678. Then list my items and update its status to RETURNED.',
  'Search for LOST items and summarize the first one.',
  'List my reports and show their statuses.',
  'Create a LOST report for "Black umbrella" in Accessories, lost at the cafeteria, phone 01098765432.',
];

function pretty(text) {
  if (typeof text !== 'string') return String(text ?? '');
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}

export default function Agent() {
  const { user } = useAuth();
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [errors, setErrors] = useState([]);

  const messagesRef = useRef([]);
  const inputRef = useRef('');
  const endRef = useRef(null);
  const loadingRef = useRef(false);

  useEffect(() => { inputRef.current = input; }, [input]);
  useEffect(() => { loadingRef.current = loading; }, [loading]);
  useEffect(() => { messagesRef.current = messages; }, [messages]);
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }); }, [messages, loading]);

  async function sendMessage(rawText) {
    const text = String(rawText ?? '').trim();
    if (!text || loadingRef.current) return;
    setErrors([]);
    setInput('');
    inputRef.current = '';
    const history = messagesRef.current
      .filter((m) => m.role === 'user' || m.role === 'assistant')
      .slice(-12)
      .map((m) => ({ role: m.role, text: m.text }));
    setMessages((prev) => [...prev, { role: 'user', text }]);
    setLoading(true);
    try {
      const data = await runAgent(text, history);
      setMessages((prev) => [...prev, { role: 'assistant', text: data.answer, result: data }]);
    } catch (err) {
      const detail = err.details?.length ? err.details.join(' ') : err.message;
      setErrors([detail]);
      setMessages((prev) => [...prev, { role: 'assistant', text: `Sorry, I could not complete that: ${detail}`, error: true }]);
    } finally {
      setLoading(false);
    }
  }

  function handleSubmit(event) {
    event.preventDefault();
    sendMessage(input);
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">AI assistant</h1>
          <p className="page-lede">
            Chat naturally in Arabic or English. I can search the board, read reports, create
            new reports and update your report status using the live MCP tools. Acting as{' '}
            <strong>{user?.name}</strong> ({user?.email}).
          </p>
        </div>
        {messages.length > 0 && (
          <button type="button" className="btn btn-ghost btn-sm" disabled={loading}
            onClick={() => { setMessages([]); setErrors([]); }}>
            New chat
          </button>
        )}
      </div>

      <div className="agent-chat">
        {messages.length === 0 && (
          <div className="agent-welcome">
            <p className="mb-2"><strong>Try asking:</strong></p>
            <div className="agent-suggestions">
              {SUGGESTIONS.map((suggestion) => (
                <button key={suggestion} type="button" className="agent-suggestion" disabled={loading}
                  onClick={() => sendMessage(suggestion)}>
                  {suggestion}
                </button>
              ))}
            </div>
            <p className="field-hint mt-3 mb-0">
              Multi-step requests run as visible tool calls (for example create → list → update).
              This is a typed chat only; the Gemini key stays on the server and never reaches the browser.
            </p>
          </div>
        )}

        {messages.map((message, index) => (
          <div key={`${message.role}-${index}`}
            className={`agent-row ${message.role === 'user' ? 'agent-row--user' : 'agent-row--assistant'}`}>
            <div className={`agent-bubble ${message.error ? 'agent-bubble--error' : ''}`}>
              <div className="agent-bubble__meta">
                {message.role === 'user' ? 'You' : 'Campus Assistant'}
              </div>
              <div className="agent-bubble__text">{message.text}</div>
              {message.result && (
                <details className="agent-trace" open={index === messages.length - 1}>
                  <summary>
                    Tool steps ({(message.result.steps || []).length}) · {(message.result.provider || 'assistant')}
                    {message.result.model ? ` · ${message.result.model}` : ''}
                  </summary>
                  <p className="field-hint mb-2">
                    Tools discovered live from MCP: {(message.result.tools || []).join(', ')}
                  </p>
                  {(message.result.steps || []).length === 0 ? (
                    <p className="field-hint mb-0">Answered directly without a tool call.</p>
                  ) : (
                    <ol className="agent-steps mb-0">
                      {(message.result.steps || []).map((step, stepIndex) => (
                        <li key={`${step.step}-${step.type}-${stepIndex}`} className="mb-2">
                          {step.type === 'tool_call' ? (
                            <>
                              <strong>Call tool <code>{step.tool}</code></strong>
                              <pre className="agent-json mt-1 mb-1">{pretty(JSON.stringify(step.arguments))}</pre>
                            </>
                          ) : (
                            <>
                              <strong>
                                Result from <code>{step.tool}</code> — {step.ok ? 'OK' : 'ERROR'}
                              </strong>
                              <pre className="agent-json mt-1 mb-1">{pretty(step.content)}</pre>
                            </>
                          )}
                        </li>
                      ))}
                    </ol>
                  )}
                </details>
              )}
            </div>
          </div>
        ))}

        {loading && (
          <div className="agent-row agent-row--assistant">
            <div className="agent-bubble agent-bubble--typing" role="status">
              Thinking and calling tools<span className="agent-dots">...</span>
            </div>
          </div>
        )}
        <div ref={endRef} />
      </div>

      <form className="agent-composer" onSubmit={handleSubmit}>
        {errors.length > 0 && (
          <div className="mb-2">
            <ErrorAlert message={errors.join(' ')} />
          </div>
        )}
        <label htmlFor="agent-message" className="visually-hidden">Message the assistant</label>
        <textarea
          id="agent-message"
          className="form-control agent-composer__input"
          rows={2}
          maxLength={2000}
          placeholder="Message Campus Assistant..."
          value={input}
          onChange={(e) => { setInput(e.target.value); inputRef.current = e.target.value; }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              handleSubmit(e);
            }
          }}
        />
        <div className="agent-composer__bar">
          <button type="submit" className="btn btn-primary btn-sm" disabled={loading || !input.trim()}>
            {loading ? 'Thinking...' : 'Send'}
          </button>
          <span className="field-hint mb-0">
            Enter to send · Shift+Enter for a new line. Voice input is disabled to keep the page simple.
          </span>
        </div>
      </form>
    </>
  );
}
