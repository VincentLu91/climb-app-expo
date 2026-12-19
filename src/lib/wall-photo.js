import * as ImagePicker from "expo-image-picker";
import { Alert } from "react-native";

export async function takeWallPhoto() {
  try {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) {
      Alert.alert("Camera access required", "Allow camera access to take a wall photo, or choose one from your gallery.");
      return null;
    }

    const result = await ImagePicker.launchCameraAsync({
      mediaTypes: ["images"],
      allowsEditing: false,
      cameraType: ImagePicker.CameraType.back,
      quality: 1,
    });

    return result.canceled ? null : result.assets?.[0] ?? null;
  } catch {
    Alert.alert("Could not take photo", "Try again or choose a wall photo from your gallery.");
    return null;
  }
}
