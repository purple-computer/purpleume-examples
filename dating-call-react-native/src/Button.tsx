import { Pressable, StyleSheet, Text } from 'react-native';

export function Button(props: { title: string; onPress: () => void; disabled?: boolean; primary?: boolean; danger?: boolean }) {
  return (
    <Pressable
      onPress={props.onPress}
      disabled={props.disabled}
      accessibilityRole="button"
      style={[styles.button, props.primary && styles.primary, props.danger && styles.danger, props.disabled && styles.disabled]}
    >
      <Text style={[styles.text, (props.primary || props.danger) && styles.strong]}>{props.title}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { borderWidth: 1, borderColor: '#8f86d6', borderRadius: 22, paddingHorizontal: 18, paddingVertical: 10 },
  primary: { backgroundColor: '#4b3f8f', borderColor: '#4b3f8f' },
  danger: { backgroundColor: '#b3261e', borderColor: '#b3261e' },
  disabled: { opacity: 0.4 },
  text: { color: '#cfc9f2', fontSize: 16, textAlign: 'center' },
  strong: { color: 'white' },
});
