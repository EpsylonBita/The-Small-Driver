import { Linking, PermissionsAndroid, Platform } from 'react-native';

export async function requestStartPermissions() {
  const { PERMISSIONS } = PermissionsAndroid;
  if (!(await PermissionsAndroid.check(PERMISSIONS.ACCESS_FINE_LOCATION))) {
    // Android 12+ requires both choices in one request to offer precise location.
    await PermissionsAndroid.requestMultiple([
      PERMISSIONS.ACCESS_FINE_LOCATION,
      PERMISSIONS.ACCESS_COARSE_LOCATION,
    ]);
  }

  if (
    Number(Platform.Version) >= 33 &&
    !(await PermissionsAndroid.check(PERMISSIONS.POST_NOTIFICATIONS))
  ) {
    await PermissionsAndroid.request(PERMISSIONS.POST_NOTIFICATIONS);
  }
}

export function openLocationSettings(permission: 'granted' | 'denied') {
  return permission === 'denied'
    ? Linking.openSettings()
    : Linking.sendIntent('android.settings.LOCATION_SOURCE_SETTINGS');
}
