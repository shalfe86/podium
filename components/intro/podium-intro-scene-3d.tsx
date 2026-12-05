'use client';

import { useRef } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import { Float, RoundedBox, Sparkles } from '@react-three/drei';
import * as THREE from 'three';

function MonolithTrio() {
  const groupRef = useRef<THREE.Group>(null);
  const leftRef = useRef<THREE.Mesh>(null);
  const centerRef = useRef<THREE.Mesh>(null);
  const rightRef = useRef<THREE.Mesh>(null);
  const lightRef = useRef<THREE.SpotLight>(null);
  const tRef = useRef(0);

  useFrame((state, delta) => {
    tRef.current += delta;
    const t = tRef.current;

    const pLeft = THREE.MathUtils.clamp((t - 0.08) * 2.4, 0, 1);
    const pRight = THREE.MathUtils.clamp((t - 0.16) * 2.4, 0, 1);
    const pCenter = THREE.MathUtils.clamp((t - 0.24) * 2.2, 0, 1);

    const easeOut = (x: number) => 1 - Math.pow(1 - x, 3);

    if (leftRef.current) {
      const e = easeOut(pLeft);
      leftRef.current.position.y = -1.6 + e * 1.45;
      leftRef.current.scale.y = Math.max(0.05, e);
    }
    if (rightRef.current) {
      const e = easeOut(pRight);
      rightRef.current.position.y = -1.6 + e * 1.3;
      rightRef.current.scale.y = Math.max(0.05, e);
    }
    if (centerRef.current) {
      const e = easeOut(pCenter);
      centerRef.current.position.y = -1.6 + e * 1.85;
      centerRef.current.scale.y = Math.max(0.05, e);
    }

    if (groupRef.current) {
      groupRef.current.rotation.y = Math.sin(t * 0.9) * 0.18 - 0.14;
      groupRef.current.rotation.z = -0.14; // Signature skewed Podium angle
    }

    if (lightRef.current) {
      lightRef.current.position.x = Math.sin(t * 1.8) * 3.5;
    }

    state.camera.position.z = THREE.MathUtils.damp(
      state.camera.position.z,
      4.4,
      2.6,
      delta,
    );
    state.camera.position.y = THREE.MathUtils.damp(
      state.camera.position.y,
      0.35,
      2.6,
      delta,
    );
    state.camera.lookAt(0, 0.1, 0);
  });

  return (
    <>
      <ambientLight intensity={0.45} color="#fff3d1" />
      <spotLight
        ref={lightRef}
        position={[2.5, 5.5, 4]}
        angle={0.55}
        penumbra={0.7}
        intensity={34}
        color="#ffe294"
      />
      <pointLight position={[-3.2, 1.8, 2.5]} intensity={6} color="#9bb0c9" />
      <pointLight position={[2.8, -1.2, 2]} intensity={5} color="#d48c46" />

      <Float speed={2} rotationIntensity={0.08} floatIntensity={0.14}>
        <group ref={groupRef} position={[0, -0.05, 0]}>
          {/* 2nd Place Silver Monolith */}
          <RoundedBox
            ref={leftRef}
            args={[0.56, 1.55, 0.56]}
            radius={0.06}
            smoothness={4}
            position={[-0.72, -1.6, 0]}
          >
            <meshStandardMaterial
              color="#aebac9"
              emissive="#1a2230"
              emissiveIntensity={0.35}
              metalness={0.88}
              roughness={0.18}
            />
          </RoundedBox>

          {/* 1st Place Championship Gold Monolith */}
          <RoundedBox
            ref={centerRef}
            args={[0.62, 2.35, 0.64]}
            radius={0.07}
            smoothness={4}
            position={[0, -1.6, 0.12]}
          >
            <meshStandardMaterial
              color="#ecc054"
              emissive="#593e08"
              emissiveIntensity={0.55}
              metalness={0.92}
              roughness={0.14}
            />
          </RoundedBox>

          {/* 3rd Place Bronze Monolith */}
          <RoundedBox
            ref={rightRef}
            args={[0.56, 1.25, 0.56]}
            radius={0.06}
            smoothness={4}
            position={[0.72, -1.6, -0.04]}
          >
            <meshStandardMaterial
              color="#c4875a"
              emissive="#3b1f0c"
              emissiveIntensity={0.35}
              metalness={0.85}
              roughness={0.22}
            />
          </RoundedBox>
        </group>
      </Float>

      <Sparkles
        count={38}
        scale={[4.5, 3.2, 2.5]}
        size={2.1}
        speed={0.6}
        opacity={0.65}
        color="#ffe394"
      />
    </>
  );
}

export function PodiumIntroScene3D() {
  return (
    <Canvas
      dpr={[1, 1.75]}
      gl={{ antialias: true, alpha: true, powerPreference: 'high-performance' }}
      camera={{ position: [0, -0.5, 5.8], fov: 36 }}
      style={{ width: '100%', height: '100%' }}
    >
      <MonolithTrio />
    </Canvas>
  );
}
