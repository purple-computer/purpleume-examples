// A responsive video grid in React Native: bestGrid picks the column count
// that makes the 16:9 tiles largest for the space the list has (it changes on
// rotation), a FlatList holds one VideoView per person, and the views the list
// reports as not visible receive the lowest quality (adaptive stream).
import { useEffect, useReducer, useRef, useState } from 'react';
import {
  FlatList,
  PermissionsAndroid,
  Platform,
  Pressable,
  StatusBar,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { PurpleumeError, Room, VideoView, type Participant, type RemoteTrackPublication, type RoomEventName, type Track } from '@purpleume/react-native';

import { JoinForm, type JoinDetails } from './src/JoinForm';
import { bestGrid, initials, TileOrder, visibleKeys } from './src/layout';
import { TOKEN_SERVER, TokenClient } from './src/token';

const GAP = 4;

const describe = (err: unknown) =>
  err instanceof PurpleumeError ? `${err.code}: ${err.message}` : err instanceof Error ? err.message : String(err);

// The room object changes in place; after these events a tile may differ.
const REFRESH_ON: RoomEventName[] = [
  'participantJoined',
  'participantLeft',
  'trackPublished',
  'trackUnpublished',
  'trackSubscribed',
  'trackUnsubscribed',
  'trackMuted',
  'trackPaused',
  'trackResumed',
  'reconnected',
];

export default function App() {
  const [room, setRoom] = useState<Room>();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const roomRef = useRef<Room>(undefined);

  useEffect(() => () => void roomRef.current?.disconnect(), []);

  const join = async (d: JoinDetails) => {
    setBusy(true);
    setStatus('Connecting...');
    const tokens = new TokenClient(TOKEN_SERVER, d.passcode, d.room, d.name);
    try {
      if (Platform.OS === 'android') {
        await PermissionsAndroid.requestMultiple([
          PermissionsAndroid.PERMISSIONS.CAMERA,
          PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
        ]);
      }
      // purpleume:excerpt start
      // Adaptive stream: each VideoView's height and its `visible` prop pick
      // the quality the server sends for it.
      const joined = await Room.connect(await tokens.fetch(), { getToken: tokens.fetch, adaptiveStream: true });
      // purpleume:excerpt end
      roomRef.current = joined;
      joined.on('disconnected', ({ reason }) => {
        roomRef.current = undefined;
        setRoom(undefined);
        setStatus(`Left the room: ${reason}`);
      });
      setRoom(joined);
      setStatus('');
      try {
        await joined.localParticipant.publishCamera();
        await joined.localParticipant.publishMicrophone();
      } catch (err) {
        setStatus(`Publishing: ${describe(err)}`);
      }
    } catch (err) {
      setStatus(describe(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaProvider>
      <StatusBar barStyle="dark-content" />
      <SafeAreaView style={styles.fill}>
        {room ? (
          <Grid room={room} />
        ) : (
          <JoinForm title="Video grid" defaultRoom="grid-demo" busy={busy} status={status} onJoin={(d) => void join(d)} />
        )}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

type Tile = { key: string; name: string; track: Track | undefined; paused: boolean };

/** The video of a participant's camera, when there is something to show. */
function tileOf(p: Participant): Tile {
  const pub = p.getPublication('camera');
  // A remote camera the server holds back because the downlink cannot carry it.
  const paused = !p.isLocal && (pub as RemoteTrackPublication | undefined)?.paused === true;
  return { key: p.identity, name: p.isLocal ? 'You' : (p.name ?? p.identity), track: pub && !pub.muted && !paused ? pub.track : undefined, paused };
}

function Grid({ room }: { room: Room }) {
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  const [box, setBox] = useState({ width: 0, height: 0 });
  // undefined until the list has reported: every view counts as shown.
  const [visible, setVisible] = useState<Set<string>>();
  const order = useRef(new TileOrder()).current;

  useEffect(() => {
    for (const name of REFRESH_ON) room.on(name, refresh);
    return () => {
      for (const name of REFRESH_ON) room.off(name, refresh);
    };
  }, [room]);

  // purpleume:excerpt start
  // A tile per person, cameras or not: you first, then in the order they came.
  const people = new Map<string, Participant>([[room.localParticipant.identity, room.localParticipant]]);
  for (const p of room.remoteParticipants.values()) people.set(p.identity, p);
  const tiles = order.order(room.localParticipant.identity, room.remoteParticipants.keys()).map((id) => tileOf(people.get(id)!));

  // The space the list has, measured on every layout: rotating the phone
  // changes it, and the columns follow.
  const fit = bestGrid(tiles.length, box.width, box.height, { gap: GAP });

  // The FlatList says which rows are on screen. A view that is not shown
  // receives the lowest quality. The callback must not change between renders.
  const onViewable = useRef(({ viewableItems }: { viewableItems: { item: Tile; isViewable: boolean }[] }) => {
    setVisible(visibleKeys(viewableItems.map((v) => ({ key: v.item.key, isViewable: v.isViewable }))));
  }).current;
  // purpleume:excerpt end

  return (
    <View style={styles.fill}>
      <View style={styles.fill} onLayout={(e: LayoutChangeEvent) => setBox(e.nativeEvent.layout)}>
        {fit.tileWidth > 0 && (
          <FlatList
            // FlatList cannot change numColumns in place: a new key makes a new list.
            key={`cols-${fit.columns}`}
            data={tiles}
            numColumns={fit.columns}
            keyExtractor={(t) => t.key}
            scrollEnabled={fit.scrolls}
            columnWrapperStyle={fit.columns > 1 ? styles.row : undefined}
            contentContainerStyle={!fit.scrolls && styles.centered}
            ItemSeparatorComponent={() => <View style={styles.separator} />}
            onViewableItemsChanged={onViewable}
            viewabilityConfig={{ itemVisiblePercentThreshold: 10 }}
            renderItem={({ item }) => (
              <View style={[styles.tile, { width: fit.tileWidth, height: fit.tileHeight }]}>
                {item.track ? (
                  <VideoView
                    track={item.track}
                    style={styles.fill}
                    visible={visible === undefined || visible.has(item.key)}
                    renderCover={() => (
                      <View style={styles.cover}>
                        <Text style={styles.coverText}>Hidden by moderation</Text>
                      </View>
                    )}
                  />
                ) : (
                  <View style={styles.cover}>
                    <Text style={styles.initials}>{initials(item.name)}</Text>
                  </View>
                )}
                <Text style={styles.label} numberOfLines={1}>
                  {item.name}
                  {item.paused ? ' · paused' : ''}
                </Text>
              </View>
            )}
          />
        )}
      </View>
      <View style={styles.bar}>
        <Text style={styles.count}>
          {tiles.length} in the call · {fit.columns} {fit.columns === 1 ? 'column' : 'columns'}
        </Text>
        <Pressable style={styles.button} onPress={() => void room.disconnect()}>
          <Text style={styles.buttonText}>Leave</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  row: { gap: GAP },
  separator: { height: GAP },
  centered: { flexGrow: 1, justifyContent: 'center', alignItems: 'center' },
  tile: { backgroundColor: 'black', borderRadius: 6, overflow: 'hidden' },
  cover: { ...StyleSheet.absoluteFill, backgroundColor: '#2b2540', alignItems: 'center', justifyContent: 'center' },
  coverText: { color: 'white' },
  initials: { color: 'white', fontSize: 28 },
  label: { position: 'absolute', left: 8, bottom: 6, right: 8, color: 'white' },
  bar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 8 },
  count: { fontSize: 16 },
  button: { backgroundColor: '#4b3f8f', borderRadius: 20, paddingHorizontal: 18, paddingVertical: 10 },
  buttonText: { color: 'white', fontSize: 16 },
});
