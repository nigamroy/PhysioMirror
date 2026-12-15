/**
 * Markdown-lite renderer for AI-generated text (coach replies, session
 * summaries). Deliberately tiny — no parser dependency:
 *
 * - newlines are preserved (blank lines become small vertical gaps),
 * - `**bold**` spans render as bold text,
 * - lines starting with `- `, `* ` or `• ` render as bullet rows with a
 *   hanging indent.
 *
 * Everything stays inside RN `<Text>` so the output inherits the bubble's
 * font size/color and stays selectable-friendly.
 */
import type { ReactNode } from 'react';
import { Text, View } from 'react-native';

const BULLET_RE = /^\s*[-*•]\s+/;
const BOLD_RE = /\*\*([^*]+)\*\*/g;

/** Split one line on `**bold**` markers → alternating plain/bold segments. */
function inlineSegments(line: string, keyPrefix: string): ReactNode[] {
  const parts = line.split(BOLD_RE);
  return parts.map((part, index) =>
    index % 2 === 1 ? (
      <Text key={`${keyPrefix}-b${index}`} className="font-bold">
        {part}
      </Text>
    ) : (
      <Text key={`${keyPrefix}-p${index}`}>{part}</Text>
    ),
  );
}

export interface MarkdownLiteProps {
  text: string;
  /** Text classes applied to every line (color, size, leading). */
  className?: string;
  /** Optional node appended at the end of the last line (streaming cursor). */
  tail?: ReactNode;
}

export function MarkdownLite({ text, className, tail }: MarkdownLiteProps) {
  const lines = text.split('\n');

  return (
    <View className="gap-1">
      {lines.map((line, index) => {
        const isLast = index === lines.length - 1;
        const key = `md-${index}`;

        if (line.trim() === '') {
          // Preserve paragraph breaks without stacking full line heights.
          return <View key={key} className="h-1.5" />;
        }

        if (BULLET_RE.test(line)) {
          return (
            <View key={key} className="flex-row items-start">
              <Text className={className}>{'  •  '}</Text>
              <Text className={`flex-1 ${className ?? ''}`}>
                {inlineSegments(line.replace(BULLET_RE, ''), key)}
                {isLast ? tail : null}
              </Text>
            </View>
          );
        }

        return (
          <Text key={key} className={className}>
            {inlineSegments(line, key)}
            {isLast ? tail : null}
          </Text>
        );
      })}
    </View>
  );
}
