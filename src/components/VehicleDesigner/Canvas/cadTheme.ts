export interface CadPalette {
  bg: string;
  gridMinor: string;
  gridMajor: string;
  ground: string;
  chassisFill: string;
  chassisStroke: string;
  batteryFill: string;
  batteryStroke: string;
  cargoFill: string;
  cargoStroke: string;
  cargoInnerStroke: string;
  sensorFill: string;
  sensorStroke: string;
  lidarFill: string;
  wheelFill: string;
  wheelRim: string;
  wheelStroke: string;
  dimPrimary: string;
  dimSecondary: string;
  dimBrand: string;
  dimLabelBg: string;
  blindFill: string;
  blindStroke: string;
  visionStroke: string;
  turnStroke: string;
  packingFill: string;
  packingStroke: string;
  axisText: string;
  cgColor: string;
  slotColors: string[];
}

const LIGHT_CAD: CadPalette = {
  bg: '#FAFBFD',
  gridMinor: 'rgba(15, 23, 42, 0.04)',
  gridMajor: 'rgba(15, 23, 42, 0.09)',
  ground: '#334155',
  chassisFill: 'rgba(71, 85, 105, 0.85)',
  chassisStroke: '#334155',
  batteryFill: 'rgba(12, 154, 104, 0.25)',
  batteryStroke: '#0C9A68',
  cargoFill: 'rgba(47, 68, 216, 0.07)',
  cargoStroke: '#2F44D8',
  cargoInnerStroke: '#4D64E9',
  sensorFill: 'rgba(232, 147, 12, 0.14)',
  sensorStroke: '#D97706',
  lidarFill: '#1E293B',
  wheelFill: '#1E293B',
  wheelRim: '#94A3B8',
  wheelStroke: '#F8FAFC',
  dimPrimary: '#475569',
  dimSecondary: '#64748B',
  dimBrand: '#2F44D8',
  dimLabelBg: 'rgba(250, 251, 253, 0.94)',
  blindFill: 'rgba(229, 72, 77, 0.14)',
  blindStroke: '#E5484D',
  visionStroke: '#0C9A68',
  turnStroke: '#2F44D8',
  packingFill: 'rgba(47, 68, 216, 0.12)',
  packingStroke: 'rgba(47, 68, 216, 0.55)',
  axisText: '#64748B',
  cgColor: '#D97706',
  slotColors: ['#2F44D8', '#E5484D', '#0C9A68', '#E8930C'],
};

const DARK_CAD: CadPalette = {
  bg: '#0E131B',
  gridMinor: 'rgba(148, 163, 184, 0.06)',
  gridMajor: 'rgba(148, 163, 184, 0.12)',
  ground: '#64748B',
  chassisFill: 'rgba(51, 65, 85, 0.78)',
  chassisStroke: '#94A3B8',
  batteryFill: 'rgba(61, 189, 138, 0.22)',
  batteryStroke: '#5BD0A2',
  cargoFill: 'rgba(141, 161, 247, 0.10)',
  cargoStroke: '#8DA1F7',
  cargoInnerStroke: '#7386F1',
  sensorFill: 'rgba(240, 168, 60, 0.15)',
  sensorStroke: '#F5BC66',
  lidarFill: '#CBD5E1',
  wheelFill: '#0F172A',
  wheelRim: '#64748B',
  wheelStroke: '#CBD5E1',
  dimPrimary: '#CBD5E1',
  dimSecondary: '#94A3B8',
  dimBrand: '#8DA1F7',
  dimLabelBg: 'rgba(14, 19, 27, 0.92)',
  blindFill: 'rgba(240, 106, 110, 0.18)',
  blindStroke: '#F58A8D',
  visionStroke: '#5BD0A2',
  turnStroke: '#8DA1F7',
  packingFill: 'rgba(141, 161, 247, 0.16)',
  packingStroke: 'rgba(141, 161, 247, 0.55)',
  axisText: '#94A3B8',
  cgColor: '#F5BC66',
  slotColors: ['#8DA1F7', '#F06A6E', '#3DBD8A', '#F0A83C'],
};

export const getCadPalette = (isDark: boolean): CadPalette => (isDark ? DARK_CAD : LIGHT_CAD);
