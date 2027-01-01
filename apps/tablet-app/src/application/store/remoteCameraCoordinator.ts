import type { AppStore } from '../AppStore';

interface RemoteCamController {
  startRemote: (
    s: AppStore,
    opts: {
      camId?: string;
      deviceName?: string;
      resolution?: '480p' | '720p' | '1080p' | '4k';
      facing?: 'environment' | 'user';
      fps?: number;
      quality?: number;
      engine?: 'jpeg' | 'h264';
      torch?: boolean;
    }
  ) => Promise<void>;
  stopRemote: () => void;
}

/**
 * Keeps the local Android device auto-registered and synced with CamerasModule.remoteNodes.
 */
export function attachRemoteCameraCoordinator(store: AppStore): void {
  let remoteCamInstance: RemoteCamController | null = null;
  let lastRemoteCamSig = '';
  let lastNodeRegisterAt = 0;

  const sync = (st: ReturnType<AppStore['getState']>): void => {
    if (st.connectionStatus !== 'connected') return;
    void import('../../infrastructure/cameraNodeIdentity').then((idMod) => {
      if (!idMod.isLocalCameraNodeEnabled()) {
        if (remoteCamInstance) {
          remoteCamInstance.stopRemote();
          lastRemoteCamSig = '';
        }
        return;
      }
      const camId = idMod.getLocalCameraNodeId();
      const camName = idMod.getLocalCameraNodeName();
      const now = Date.now();
      if (now - lastNodeRegisterAt > 20_000) {
        lastNodeRegisterAt = now;
        void store.triggerAction('cameras', 'register_remote_node', { id: camId, name: camName });
      }

      const camState = st.moduleStates.cameras as {
        remoteNodes?: Array<{
          id: string;
          name: string;
          enabled: boolean;
          resolution: '480p' | '720p' | '1080p' | '4k';
          facing: 'environment' | 'user';
          fps: number;
          quality: number;
          engine?: 'jpeg' | 'h264';
          torch?: boolean;
        }>;
      } | undefined;
      const myNode = camState?.remoteNodes?.find((n) => n.id === camId);
      if (!myNode) return;

      const sig = JSON.stringify([
        myNode.enabled,
        myNode.resolution,
        myNode.facing,
        myNode.fps,
        myNode.quality,
        myNode.engine || 'jpeg',
        Boolean(myNode.torch),
      ]);
      if (sig === lastRemoteCamSig) return;
      lastRemoteCamSig = sig;

      if (myNode.enabled) {
        void import('../../ui/views/modules/cameras/ObsCamSender').then(({ ObsCamSender }) => {
          if (!remoteCamInstance) remoteCamInstance = new ObsCamSender();
          void remoteCamInstance
            .startRemote(store, {
              camId: myNode.id,
              deviceName: myNode.name,
              resolution: myNode.resolution,
              facing: myNode.facing,
              fps: myNode.fps,
              quality: myNode.quality,
              engine: myNode.engine || 'jpeg',
              torch: Boolean(myNode.torch),
            })
            .then(() => {
              if (!remoteCamInstance) lastRemoteCamSig = '';
            })
            .catch(() => {
              lastRemoteCamSig = '';
            });
        });
      } else {
        remoteCamInstance?.stopRemote();
      }
    });
  };

  store.subscribe(sync);
  setInterval(() => sync(store.getState()), 25_000);
  window.addEventListener('artag-camera-node-changed', () => {
    lastNodeRegisterAt = 0;
    lastRemoteCamSig = '';
    sync(store.getState());
  });
}
