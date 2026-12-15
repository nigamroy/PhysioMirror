/**
 * Single chat bubble for the AI coach screen.
 * User messages sit right in blue; coach replies sit left on a white card.
 */
import { Text, View } from 'react-native';

import type { AiChatMessage } from '../ai/client';

export interface AiChatBubbleProps {
  message: AiChatMessage;
  testID?: string;
}

export function AiChatBubble({ message, testID }: AiChatBubbleProps) {
  const isUser = message.role === 'user';
  return (
    <View
      testID={testID ?? `ai-chat-${isUser ? 'user' : 'coach'}`}
      className={`max-w-[85%] rounded-2xl px-4 py-3 ${
        isUser
          ? 'self-end rounded-br-sm bg-sky-700'
          : 'self-start rounded-bl-sm border border-slate-200 bg-white'
      }`}
    >
      <Text className={`text-base leading-6 ${isUser ? 'text-white' : 'text-slate-800'}`}>
        {message.content}
      </Text>
    </View>
  );
}
