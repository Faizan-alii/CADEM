import { PIN_LENGTH } from "@/constants/policy";
import { TextField, type TextFieldProps } from "@/components/TextField";

type PinFieldProps = Omit<
  TextFieldProps,
  "secureTextEntry" | "keyboardType" | "maxLength" | "onChangeText"
> & { onChangeText: (digits: string) => void };

// Masked numeric PIN input. Only digits are kept.
export function PinField({ onChangeText, ...rest }: PinFieldProps) {
  return (
    <TextField
      {...rest}
      secureTextEntry
      keyboardType="number-pad"
      inputMode="numeric"
      maxLength={PIN_LENGTH}
      autoComplete="off"
      autoCorrect={false}
      importantForAutofill="no"
      contextMenuHidden
      onChangeText={(text) => onChangeText(text.replace(/[^0-9]/g, "").slice(0, PIN_LENGTH))}
    />
  );
}
