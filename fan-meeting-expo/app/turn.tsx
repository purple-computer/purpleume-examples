// The fan's turn: asks the server every two seconds where the ticket is. In
// the queue: the place. Called: the call with the talent (components/
// TurnCall.tsx). Used: thank you. The server moves the queue on with these
// requests, so the app only has to keep asking.
import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, Text } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { TurnCall } from '../components/TurnCall';
import { FanServer, type Turn } from '../src/api';
import { SERVER_URL } from '../src/config';
import { screenOf } from '../src/turn';

const server = new FanServer(SERVER_URL);
const POLL_MS = 2000;

export default function TurnPage() {
  const [turn, setTurn] = useState<Turn | null>();
  const [offset, setOffset] = useState(0);
  const [problem, setProblem] = useState('');
  const calledBefore = useRef(false);

  const poll = useCallback(async () => {
    try {
      const t = await server.turn();
      setProblem('');
      if (t) setOffset(t.now - Date.now());
      setTurn(t);
    } catch (err) {
      setProblem(`Connection to the server lost. Trying again... (${err instanceof Error ? err.message : String(err)})`);
    }
  }, []);

  useEffect(() => {
    void poll();
    const timer = setInterval(() => void poll(), POLL_MS);
    return () => clearInterval(timer);
  }, [poll]);

  const screen = turn === undefined ? undefined : screenOf(turn);
  if (screen === 'call') calledBefore.current = true;
  useEffect(() => {
    // No ticket, or called and back to unused: the fan did not join in time.
    if (screen === 'ticket') router.replace(calledBefore.current ? '/?again=1' : '/');
  }, [screen]);

  return (
    <SafeAreaView style={styles.page}>
      {screen === undefined && <Text style={styles.text}>Loading...</Text>}
      {screen === 'queued' && turn && (
        <Text style={styles.text} testID="waiting">
          Hello {turn.name}. You are number {turn.position} in the queue; each turn is {turn.turnSeconds} seconds. Keep the app open: your camera turns on when it is your
          turn.
        </Text>
      )}
      {screen === 'call' && turn && <TurnCall server={server} polledEndsAt={turn.endsAt} offset={offset} onDisconnected={() => void poll()} />}
      {screen === 'thanks' && turn && <Text style={styles.title}>Thank you for coming, {turn.name}!</Text>}
      {problem ? <Text style={styles.problem}>{problem}</Text> : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, padding: 16, gap: 12 },
  title: { color: 'white', fontSize: 24, textAlign: 'center', marginTop: 48 },
  text: { color: 'white', fontSize: 17, lineHeight: 24 },
  problem: { color: '#ffd479' },
});
