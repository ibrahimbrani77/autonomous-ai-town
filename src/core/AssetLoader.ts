import { AssetContainer, LoadAssetContainerAsync, Scene } from "@babylonjs/core";
import "@babylonjs/loaders/glTF";

/**
 * Loads 3D models (.glb / .gltf) from public/assets into an AssetContainer
 * so assets can be instantiated cleanly across levels or entities.
 */
export async function loadModelContainer(
  scene: Scene,
  assetPath: string
): Promise<AssetContainer> {
  return LoadAssetContainerAsync(assetPath, scene);
}
