import { Platform } from 'react-native';

/**
 * The token server in server/. By default your computer: the Android emulator
 * reaches it as 10.0.2.2, the iOS Simulator as 127.0.0.1. For a phone, put
 * the https:// address of your deployed server here (never the API key
 * secret or a passcode).
 */
export const TOKEN_SERVER = Platform.OS === 'android' ? 'http://10.0.2.2:3001' : 'http://127.0.0.1:3001';
