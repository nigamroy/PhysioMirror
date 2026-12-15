import { Pressable, Text, View } from 'react-native';

interface ChecklistRowProps {
  checked: boolean;
  onToggle: () => void;
  title: string;
  body?: string;
  testID?: string;
}

/**
 * One tap-to-check row of the camera-setup checklist: a round checkbox,
 * a short title and a one-line hint. State is session-only — the list is
 * a pre-flight reminder, not a persisted form.
 */
export function ChecklistRow({ checked, onToggle, title, body, testID }: ChecklistRowProps) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      onPress={onToggle}
      className="mb-2 flex-row items-center rounded-xl border border-slate-200 bg-white px-4 py-3 active:bg-slate-100"
    >
      <View
        className={`h-7 w-7 items-center justify-center rounded-full border-2 ${
          checked ? 'border-sky-700 bg-sky-700' : 'border-slate-300 bg-white'
        }`}
      >
        {checked ? <Text className="text-sm font-bold text-white">✓</Text> : null}
      </View>
      <View className="ml-3 flex-1">
        <Text className="text-base font-semibold text-slate-900">{title}</Text>
        {body ? <Text className="mt-0.5 text-sm text-slate-600">{body}</Text> : null}
      </View>
    </Pressable>
  );
}
