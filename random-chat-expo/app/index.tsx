// The first page: the rules. Replace them with your own terms of use and age
// check. Agreeing opens the chat page; the camera and microphone are asked
// for there, when the user taps Start.
import { router } from 'expo-router';
import { Pressable, StyleSheet, Text } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

export default function Rules() {
  return (
    <SafeAreaView style={styles.page}>
      <Text style={styles.title}>Random video chat</Text>
      <Text style={styles.text}>You will be paired with a random person for a video call. Before you start:</Text>
      <Text style={styles.text}>- You must be 18 or older.</Text>
      <Text style={styles.text}>
        - No nudity, sexual content, violence or anything dangerous. Video is checked automatically and flagged video is
        hidden.
      </Text>
      <Text style={styles.text}>- Tap Report if someone breaks the rules. People who are reported or flagged are removed.</Text>
      <Text style={styles.text}>The app uses your camera and microphone for the call; it asks for them when you tap Start.</Text>
      <Pressable onPress={() => router.replace('/chat')} style={styles.button} accessibilityRole="button">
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
