'use client';

import { useMemo, useRef } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import { OrbitControls, RoundedBox } from '@react-three/drei';
import * as THREE from 'three';

export interface FootballField3DProps {
  percent: number | null;
  direction: 1 | -1;
  distance: number | null;
  redZone: boolean;
  active: boolean;
}

const FIELD_LENGTH = 10; // 100 yards => 1 unit = 10 yards
const FIELD_WIDTH = 4.4;
const ENDZONE_LENGTH = 1.0;

function percentToX(percent: number): number {
  return (percent / 100 - 0.5) * FIELD_LENGTH;
}

function Football3D({
  targetX,
  direction,
  active,
}: {
  targetX: number;
  direction: 1 | -1;
  active: boolean;
}) {
  const groupRef = useRef<THREE.Group>(null);
  const ballRef = useRef<THREE.Group>(null);
  const currentX = useRef(targetX);

  useFrame((state, delta) => {
    currentX.current = THREE.MathUtils.damp(
      currentX.current,
      targetX,
      5.5,
      delta,
    );
    if (groupRef.current) {
      const t = state.clock.elapsedTime;
      groupRef.current.position.x = currentX.current;
      groupRef.current.position.y = 0.42 + Math.sin(t * 2.6) * 0.06;
    }
    if (ballRef.current) {
      ballRef.current.rotation.x += delta * (active ? 1.8 : 0.4);
    }
  });

  return (
    <group ref={groupRef} position={[targetX, 0.42, 0]}>
      {/* Ground projection halo */}
      <mesh position={[0, -0.39, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[0.18, 0.34, 32]} />
        <meshBasicMaterial
          color="#e5b84b"
          transparent
          opacity={0.78}
          side={THREE.DoubleSide}
        />
      </mesh>
      {/* Sculpted 3D Football */}
      <group ref={ballRef} rotation={[0, 0, direction * -0.18]}>
        <mesh scale={[1.55, 0.92, 0.92]} castShadow>
          <sphereGeometry args={[0.17, 24, 16]} />
          <meshStandardMaterial
            color="#8b4726"
            roughness={0.55}
            metalness={0.12}
          />
        </mesh>
        {/* White laces strip */}
        <mesh position={[0, 0.145, 0]}>
          <boxGeometry args={[0.16, 0.025, 0.04]} />
          <meshStandardMaterial color="#f4f7fb" roughness={0.4} />
        </mesh>
      </group>
      {/* Direction chevron */}
      <mesh
        position={[direction * 0.46, -0.37, 0]}
        rotation={[-Math.PI / 2, 0, direction === 1 ? -Math.PI / 2 : Math.PI / 2]}
      >
        <coneGeometry args={[0.12, 0.22, 3]} />
        <meshBasicMaterial color="#82c3fa" />
      </mesh>
    </group>
  );
}

function ScrimmageLines({
  ballX,
  firstDownX,
}: {
  ballX: number;
  firstDownX: number | null;
}) {
  const losRef = useRef<THREE.Mesh>(null);
  const fdRef = useRef<THREE.Mesh>(null);

  useFrame((_state, delta) => {
    if (losRef.current) {
      losRef.current.position.x = THREE.MathUtils.damp(
        losRef.current.position.x,
        ballX,
        6,
        delta,
      );
    }
    if (fdRef.current && firstDownX !== null) {
      fdRef.current.position.x = THREE.MathUtils.damp(
        fdRef.current.position.x,
        firstDownX,
        6,
        delta,
      );
    }
  });

  return (
    <>
      <mesh ref={losRef} position={[ballX, 0.025, 0]}>
        <boxGeometry args={[0.055, 0.02, FIELD_WIDTH - 0.12]} />
        <meshStandardMaterial
          color="#2ee585"
          emissive="#2ee585"
          emissiveIntensity={1.6}
        />
      </mesh>
      {firstDownX !== null && (
        <mesh ref={fdRef} position={[firstDownX, 0.025, 0]}>
          <boxGeometry args={[0.055, 0.02, FIELD_WIDTH - 0.12]} />
          <meshStandardMaterial
            color="#ffd54f"
            emissive="#ffca28"
            emissiveIntensity={1.6}
          />
        </mesh>
      )}
    </>
  );
}

function RedZoneGlow({ side }: { side: -1 | 1 }) {
  const matRef = useRef<THREE.MeshBasicMaterial>(null);

  useFrame((state) => {
    if (matRef.current) {
      matRef.current.opacity =
        0.14 + Math.sin(state.clock.elapsedTime * 3.2) * 0.07;
    }
  });

  return (
    <mesh
      position={[side * (FIELD_LENGTH / 2 - 1.0), 0.022, 0]}
      rotation={[-Math.PI / 2, 0, 0]}
    >
      <planeGeometry args={[2.0, FIELD_WIDTH - 0.12]} />
      <meshBasicMaterial
        ref={matRef}
        color="#f58383"
        transparent
        opacity={0.18}
      />
    </mesh>
  );
}

function StadiumField({
  percent,
  direction,
  distance,
  redZone,
  active,
}: FootballField3DProps) {
  const stripes = useMemo(() => Array.from({ length: 10 }, (_, i) => i), []);
  const yardLines = useMemo(() => Array.from({ length: 21 }, (_, i) => i), []);
  const ballX = percent !== null ? percentToX(percent) : null;
  const firstDownX =
    percent !== null && distance !== null && distance > 0
      ? percentToX(Math.min(100, Math.max(0, percent + direction * distance)))
      : null;

  return (
    <group position={[0, -0.1, 0]}>
      {/* Stadium outer sideline deck */}
      <RoundedBox
        args={[FIELD_LENGTH + ENDZONE_LENGTH * 2 + 0.65, 0.24, FIELD_WIDTH + 0.7]}
        radius={0.08}
        smoothness={3}
        position={[0, -0.14, 0]}
        receiveShadow
      >
        <meshStandardMaterial
          color="#101c2a"
          roughness={0.65}
          metalness={0.35}
        />
      </RoundedBox>

      {/* Main turf surface */}
      <mesh position={[0, 0, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[FIELD_LENGTH, FIELD_WIDTH]} />
        <meshStandardMaterial color="#184730" roughness={0.88} metalness={0.05} />
      </mesh>

      {/* Alternating turf mower stripes */}
      {stripes.map((index) => (
        <mesh
          key={`stripe-${index}`}
          position={[-FIELD_LENGTH / 2 + 0.25 + index * 1.0, 0.004, 0]}
          rotation={[-Math.PI / 2, 0, 0]}
          receiveShadow
        >
          <planeGeometry args={[0.5, FIELD_WIDTH]} />
          <meshStandardMaterial
            color="#1e553a"
            roughness={0.9}
            metalness={0.04}
          />
        </mesh>
      ))}

      {/* Left (Home) & Right (Away) End Zones */}
      <mesh
        position={[-(FIELD_LENGTH / 2 + ENDZONE_LENGTH / 2), 0.006, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
        receiveShadow
      >
        <planeGeometry args={[ENDZONE_LENGTH, FIELD_WIDTH]} />
        <meshStandardMaterial color="#152b44" roughness={0.78} metalness={0.12} />
      </mesh>
      <mesh
        position={[FIELD_LENGTH / 2 + ENDZONE_LENGTH / 2, 0.006, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
        receiveShadow
      >
        <planeGeometry args={[ENDZONE_LENGTH, FIELD_WIDTH]} />
        <meshStandardMaterial color="#1c273b" roughness={0.78} metalness={0.12} />
      </mesh>

      {/* Yard lines */}
      {yardLines.map((index) => {
        const x = -FIELD_LENGTH / 2 + index * 0.5;
        const major = index % 2 === 0;
        return (
          <mesh
            key={`yard-${index}`}
            position={[x, 0.012, 0]}
            rotation={[-Math.PI / 2, 0, 0]}
          >
            <planeGeometry args={[major ? 0.032 : 0.016, FIELD_WIDTH - 0.1]} />
            <meshBasicMaterial
              color="#dce8f5"
              transparent
              opacity={major ? 0.75 : 0.35}
            />
          </mesh>
        );
      })}

      {/* Midfield emblem ring */}
      <mesh position={[0, 0.015, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[0.42, 0.5, 40]} />
        <meshBasicMaterial color="#e5b84b" transparent opacity={0.72} />
      </mesh>

      {/* Red zone highlight */}
      {redZone && ballX !== null && (
        <RedZoneGlow side={direction === 1 ? 1 : -1} />
      )}

      {/* Live broadcast scrimmage & first down lines + 3D Football */}
      {ballX !== null && (
        <>
          <ScrimmageLines ballX={ballX} firstDownX={firstDownX} />
          <Football3D
            targetX={ballX}
            direction={direction}
            active={active}
          />
        </>
      )}
    </group>
  );
}

export function FootballField3D(props: FootballField3DProps) {
  return (
    <Canvas
      dpr={[1, 2]}
      shadows
      gl={{ antialias: true, alpha: true, powerPreference: 'high-performance' }}
      camera={{ position: [0, 4.3, 6.2], fov: 36 }}
      style={{ width: '100%', height: '100%' }}
    >
      <ambientLight intensity={0.7} color="#cfe4ff" />
      <directionalLight
        position={[4, 9, 5]}
        intensity={1.9}
        color="#fff8e8"
        castShadow
      />
      <pointLight position={[-6, 4.5, -2]} intensity={1.2} color="#559ef8" />
      <pointLight position={[6, 4.5, -2]} intensity={1.2} color="#82c3fa" />

      <StadiumField {...props} />

      <OrbitControls
        enableZoom={false}
        enablePan={false}
        maxPolarAngle={Math.PI / 2.25}
        minPolarAngle={Math.PI / 5.5}
        maxAzimuthAngle={Math.PI / 4}
        minAzimuthAngle={-Math.PI / 4}
      />
    </Canvas>
  );
}
