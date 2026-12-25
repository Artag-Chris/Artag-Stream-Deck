package com.artag.streamdeck;

import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;

final class WolHelper {
    private WolHelper() {}

    static boolean sendLocalWol(String mac) {
        if (mac == null) return false;
        String clean = mac.trim().replace(":", "").replace("-", "");
        if (!clean.matches("^[0-9a-fA-F]{12}$")) return false;

        byte[] macBytes = new byte[6];
        for (int i = 0; i < 6; i++) {
            macBytes[i] = (byte) Integer.parseInt(clean.substring(i * 2, i * 2 + 2), 16);
        }

        byte[] packet = new byte[102];
        for (int i = 0; i < 6; i++) packet[i] = (byte) 0xFF;
        for (int i = 6; i < packet.length; i += 6) {
            System.arraycopy(macBytes, 0, packet, i, 6);
        }

        new Thread(() -> {
            try (DatagramSocket socket = new DatagramSocket()) {
                socket.setBroadcast(true);
                String[] broadcasts = new String[]{"255.255.255.255", "192.168.80.255"};
                for (int attempt = 0; attempt < 3; attempt++) {
                    for (String ip : broadcasts) {
                        InetAddress addr = InetAddress.getByName(ip);
                        socket.send(new DatagramPacket(packet, packet.length, addr, 9));
                    }
                    Thread.sleep(120);
                }
            } catch (Exception ignored) {}
        }).start();
        return true;
    }
}
