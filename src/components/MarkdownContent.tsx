import { useState, type ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Check, Copy } from 'lucide-react';

interface CodeBlockProps {
  language: string;
  code: string;
}

function CodeBlock({ language, code }: CodeBlockProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Fallback copy method inside iframe
      const textarea = document.createElement('textarea');
      textarea.value = code;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    }
  };

  return (
    <div className="my-3 overflow-hidden rounded-xl border border-[#3B2A20] bg-[#1F1612] text-[#FBF4EE]">
      <div className="flex items-center justify-between border-b border-[#34251C] bg-[#281C16] px-3.5 py-2 text-xs">
        <span className="font-mono text-[#D6B8A6]">{language || 'code'}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium text-[#EBD6C9] transition-colors hover:bg-[#3A281F] hover:text-white cursor-pointer"
        >
          {copied ? (
            <>
              <Check className="h-3.5 w-3.5 text-orange-400" />
              <span>복사됨</span>
            </>
          ) : (
            <>
              <Copy className="h-3.5 w-3.5" />
              <span>코드 복사</span>
            </>
          )}
        </button>
      </div>
      <pre className="overflow-x-auto p-3.5 font-mono text-[13px] leading-relaxed">
        <code>{code}</code>
      </pre>
    </div>
  );
}

interface MarkdownContentProps {
  text: string;
  inverted?: boolean;
}

export function MarkdownContent({ text, inverted = false }: MarkdownContentProps) {
  if (!text) return null;

  if (inverted) {
    return (
      <div className="whitespace-pre-wrap break-words text-[15px] leading-relaxed">
        {text}
      </div>
    );
  }

  return (
    <div className="lumi-prose break-words text-[15px] text-[#261912]">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          pre({ children }) {
            return <>{children}</>;
          },
          code(props) {
            const { className, children } = props as {
              className?: string;
              children?: ReactNode;
            };
            const match = /language-([\w-]+)/.exec(className || '');
            const rawText = String(children ?? '').replace(/\n$/, '');
            const isBlock = Boolean(match) || rawText.includes('\n');
            if (isBlock) {
              return <CodeBlock language={match?.[1] || ''} code={rawText} />;
            }
            return (
              <code className="rounded bg-[#FFF1E6] px-1.5 py-0.5 font-mono text-[13px] text-[#B4440B]">
                {children}
              </code>
            );
          },
          a({ href, children }) {
            const safeHref =
              href && (href.startsWith('http://') || href.startsWith('https://') || href.startsWith('mailto:'))
                ? href
                : undefined;
            if (!safeHref) return <span>{children}</span>;
            return (
              <a href={safeHref} target="_blank" rel="noopener noreferrer">
                {children}
              </a>
            );
          },
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}
