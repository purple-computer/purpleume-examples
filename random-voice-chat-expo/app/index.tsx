// The first page: the rules. Replace them with your own terms of use and age
// check. Agreeing opens the call page; the microphone is asked for there,
// when the user taps Talk.
import { router } from 'expo-router';
import { Pressable, StyleSheet, Text } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

export default function Rules() {
  return (
    <SafeAreaView style={styles.page}>
      <Text style={styles.title}>Random voice chat</Text>
      <Text style={styles.text}>You will be paired with a random stranger for a voice call. No camera, no names: each of you gets a random nickname.</Text>
      <Text style={styles.text}>- You must be 18 or older.</Text>
      <Text style={styles.text}>- Be kind. No harassment, threats or hate.</Text>
      <Text style={styles.text}>- Tap Report if someone breaks the rules. People who are reported are removed and cannot be matched for a day.</Text>
      <Pressable onPress={() => router.replace('/talk')} style={styles.button} accessibilityRole="button">
        <Text style={styles.buttonText}>I am 18 or older and agree</Text>
      </Pressable>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, padding: 24, justifyContent: 'center', gap: 12 },
  title: { color: 'white', fontSize: 26, marginBottom: 8 },
  text: { color: '#ddd', fontSize: 16 },
  button: { marginTop: 16, backgroundColor: '#4b3f8f', borderRadius: 24, paddingVertical: 12, alignItems: 'center' },
  buttonText: { color: 'white', fontSize: 17 },
});
