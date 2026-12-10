// A visit: /visit/<id>. Before the visit (the round trip, the permissions,
// a name), the waiting room, then the visit itself. The server gives the
// patient a token only after the clinician pressed Admit on the clinic page.
import { useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { PermissionsAndroid, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { listRegions, measureRtt } from '@purpleume/react-native';

import { VisitCall } from '../../components/VisitCall';
import { VISIT_ID, VisitServer } from '../../src/api';
import { SERVER_URL } from '../../src/config';
import { afterPoll, POLL_MS, rttText, WAIT_LIMIT_MS } from '../../src/waiting';

const server = new VisitServer(SERVER_URL);

type Stage = 'check' | 'waiting' | 'visit' | 'ended';

export default function VisitPage() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [stage, setStage] = useState<Stage>('check');
  const [ended, setEnded] = useState('');
  const end = (text: string) => {
    setEnded(text);
    setStage('ended');
  };

  if (typeof id !== 'string' || !VISIT_ID.test(id)) return <Message text="This is not a visit link." />;
  return (
    <SafeAreaView style={styles.page}>
      {stage === 'check' && <Check id={id} onReady={(status) => setStage(status === 'admitted' ? 'visit' : 'waiting')} onEnded={end} />}
      {stage === 'waiting' && <Waiting id={id} onAdmitted={() => setStage('visit')} onEnded={end} />}
      {stage === 'visit' && <VisitCall getToken={() => server.token(id)} onEnded={end} />}
      {stage === 'ended' && (
        <Text style={styles.title} testID="ended">
          {ended}
        </Text>
      )}
    </SafeAreaView>
  );
}

/** Before the waiting room: the round trip to purpleUMe, the camera and microphone, a name. */
function Check({ id, onReady, onEnded }: { id: string; onReady: (status: string) => void; onEnded: (text: string) => void }) {
  const [rtt, setRtt] = useState('Measuring the connection...');
  const [name, setName] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    let gone = false;
    // Needs no token and is not billed.
    listRegions()
      .then((regions) => {
        const region = regions.find((r) => r.status === 'available') ?? regions[0];
        if (!region) throw new Error('no region');
        return measureRtt({ pingUrl: region.pingUrl });
      })
      .then((r) => !gone && setRtt(rttText(r.rttMs)))
      .catch(() => !gone && setRtt(rttText(null)));
    return () => {
      gone = true;
    };
  }, []);

  const ready = async () => {
    // Asked now, so that the visit does not start with a system prompt.
    // iOS asks the first time the camera starts, with the text from app.json.
    if (Platform.OS === 'android') {
      const result = await PermissionsAndroid.requestMultiple([PermissionsAndroid.PERMISSIONS.CAMERA, PermissionsAndroid.PERMISSIONS.RECORD_AUDIO]);
      if (!Object.values(result).every((r) => r === PermissionsAndroid.RESULTS.GRANTED)) {
        return setError('Allow the camera and the microphone for this app in the system settings.');
      }
    }
    try {
      onReady(await server.checkIn(id, name));
    } catch (err) {
      const next = afterPoll(err);
      if (next.kind === 'ended') onEnded(next.text);
      else setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <View style={styles.form}>
      <Text style={styles.title}>Before your visit</Text>
      <Text style={styles.text} testID="rtt">
        {rtt}
      </Text>
      <Text style={styles.label}>Your name</Text>
      <TextInput value={name} onChangeText={setName} maxLength={40} style={styles.input} accessibilityLabel="Your name" />
      <Pressable onPress={() => void ready()} disabled={!name.trim()} style={[styles.button, !name.trim() && styles.disabled]} accessibilityRole="button">
        <Text style={styles.buttonText}>I am ready</Text>
      </Pressable>
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </View>
  );
}

/** The waiting room: asks the server every few seconds until Admit, for an hour at most. */
function Waiting({ id, onAdmitted, onEnded }: { id: string; onAdmitted: () => void; onEnded: (text: string) => void }) {
  const [round, setRound] = useState(0);
  const [stopped, setStopped] = useState(false);
  const [problem, setProblem] = useState('');
  // The parent passes new functions on every render: keep the latest in refs
  // so that the polling below starts once.
  const admitted = useRef(onAdmitted);
  const ended = useRef(onEnded);
  admitted.current = onAdmitted;
  ended.current = onEnded;

  useEffect(() => {
    const until = Date.now() + WAIT_LIMIT_MS;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let gone = false;
    async function ask() {
      const next = afterPoll(await server.status(id).catch((err: unknown) => err));
      if (gone) return;
      if (next.kind === 'admitted') return admitted.current();
      if (next.kind === 'ended') return ended.current(next.text);
      setProblem(next.problem);
      if (Date.now() > until) return setStopped(true);
      timer = setTimeout(ask, POLL_MS);
    }
    void ask();
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [id, round]);

  return (
    <View style={styles.form}>
      <Text style={styles.title}>Waiting room</Text>
      {stopped ? (
        <>
          <Text style={styles.text}>You have waited an hour.</Text>
          <Pressable onPress={() => (setStopped(false), setRound((r) => r + 1))} style={styles.button} accessibilityRole="button">
            <Text style={styles.buttonText}>Keep waiting</Text>
          </Pressable>
        </>
      ) : (
        <Text style={styles.text} testID="waiting">
          The clinician will let you in shortly. Keep the app open.
        </Text>
      )}
      {problem ? <Text style={styles.note}>{problem}</Text> : null}
    </View>
  );
}

function Message({ text }: { text: string }) {
  return (
    <SafeAreaView style={styles.page}>
      <Text style={styles.error}>{text}</Text>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, padding: 16 },
  form: { gap: 8 },
  title: { color: 'white', fontSize: 24, marginBottom: 8 },
  text: { color: '#ddd', fontSize: 16 },
  label: { color: '#ccc', marginTop: 12 },
  input: { color: 'white', borderWidth: 1, borderColor: '#555', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 10, fontSize: 16 },
  button: { marginTop: 16, backgroundColor: '#4b3f8f', borderRadius: 24, paddingVertical: 12, alignItems: 'center' },
  disabled: { opacity: 0.4 },
  buttonText: { color: 'white', fontSize: 17 },
  error: { color: '#ff8a80', marginTop: 8 },
  note: { color: '#ffd479' },
});
