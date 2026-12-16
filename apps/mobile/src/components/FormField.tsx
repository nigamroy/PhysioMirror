import { Text, TextInput, View, type KeyboardTypeOptions } from 'react-native';

interface FormFieldProps {
  label: string;
  value: string;
  onChangeText: (text: string) => void;
  placeholder?: string;
  secureTextEntry?: boolean;
  keyboardType?: KeyboardTypeOptions;
  autoCapitalize?: 'none' | 'sentences' | 'words' | 'characters';
  testID?: string;
  /** Persistent helper line under the input (e.g. a format requirement). */
  hint?: string;
}

/** Labelled text input matching the app's card styling. */
export function FormField({
  label,
  value,
  onChangeText,
  placeholder,
  secureTextEntry = false,
  keyboardType,
  autoCapitalize = 'none',
  testID,
  hint,
}: FormFieldProps) {
  return (
    <View className="mb-4">
      <Text className="mb-1.5 text-sm font-medium text-slate-700">{label}</Text>
      <TextInput
        testID={testID}
        accessibilityLabel={label}
        className="min-h-[48px] rounded-xl border border-slate-300 bg-white px-4 py-3 text-base text-slate-900"
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor="#94a3b8"
        secureTextEntry={secureTextEntry}
        keyboardType={keyboardType}
        autoCapitalize={autoCapitalize}
        autoCorrect={false}
      />
      {hint ? <Text className="mt-1 text-sm text-slate-500">{hint}</Text> : null}
    </View>
  );
}
