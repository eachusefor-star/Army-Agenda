import { Fragment } from 'react';
import { TEAM_MEMBERS } from '../shared/types';

const MEMBER_NAMES_PATTERN = TEAM_MEMBERS.map((m) =>
  m.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
).join('|');

const MENTION_SPLIT_REGEX = new RegExp(
  `(@(?:${MEMBER_NAMES_PATTERN}))(?=$|[\\s،,.:؛!؟()\\-])`,
  'gu'
);

interface RichArabicTextProps {
  text: string;
  className?: string;
}

/**
 * Safely renders Arabic text with subtle Royal Blue emphasis on @member mentions
 * using pure React text nodes (no raw HTML injection).
 */
export function RichArabicText({ text, className = '' }: RichArabicTextProps) {
  const parts = text.split(MENTION_SPLIT_REGEX);

  return (
    <span className={className}>
      {parts.map((part, idx) => {
        if (part.startsWith('@') && TEAM_MEMBERS.some((m) => `@${m.name}` === part)) {
          return (
            <span
              key={idx}
              className="inline-block rounded-md px-1.5 py-0.5 mx-0.5 font-semibold text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-500/15"
            >
              {part}
            </span>
          );
        }
        return <Fragment key={idx}>{part}</Fragment>;
      })}
    </span>
  );
}
