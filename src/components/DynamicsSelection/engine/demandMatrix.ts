import {
  buildReportFileBase,
  saveTextReport,
} from '../../../utils/reportExport';
import type {
  MassAndCgState,
  ValidationIssue,
  VehiclePhysicsParams,
} from '../types';
import {
  GRAVITY_MS2,
  MOTOR_POWER_TORQUE_CONST,
} from './constants';
import {
  computeDriveAdhesionForceN,
  computeDrivingResistanceN,
  computeMassAndCg,
  computeMaxRpmSpeedMs,
  computeMotorRpm,
  computeUphillAxleLoads,
  gradePctToTrig,
  validatePhysicsInvariants,
} from './longitudinalModel';

export type DemandMatrixMode = 'peak' | 'rated';
export type DemandMatrixDensity = 'standard' | 'fine';
export type DemandCellStatus = 'ok' | 'torque' | 'power' | 'adhesion' | 'rpm';

export interface DemandMatrixSpeedColumn {
  speedKmh: number;
  motorRpm: number;
  exceedsMaxRpm: boolean;
}

export interface DemandMatrixCell {
  gradePct: number;
  speedKmh: number;
  motorRpm: number;
  requiredForceN: number;
  requiredWheelTorqueNm: number;
  requiredMotorTorqueNm: number;
  requiredMotorPowerKw: number;
  adhesionLimitN: number;
  availableMotorTorqueNm: number;
  availableMotorPowerKw: number;
  torqueMarginPct: number;
  powerMarginPct: number;
  adhesionMarginPct: number;
  loadUtilization: number;
  wheelieWarning: boolean;
  status: DemandCellStatus;
}

export interface DemandMatrixRow {
  gradePct: number;
  staticForceN: number;
  staticMotorTorqueNm: number;
  cells: DemandMatrixCell[];
}

export interface DemandMatrixResult {
  valid: boolean;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
  mode: DemandMatrixMode;
  density: DemandMatrixDensity;
  massState: MassAndCgState | null;
  vMaxRpmKmh: number;
  motorTorqueLimitNm: number;
  motorPowerLimitKw: number;
  motorMaxRpm: number;
  speedColumns: DemandMatrixSpeedColumn[];
  rows: DemandMatrixRow[];
  statusCounts: Record<DemandCellStatus, number>;
  totalCells: number;
  feasibleRatio: number;
}

const STANDARD_GRADES = [0, 2, 4, 6, 8, 10, 12, 15, 18, 20, 25, 30, 35, 40];
const FINE_GRADES = [
  0, 1, 2, 3, 4, 5, 6, 8, 10, 12, 14, 16, 18, 20, 22, 25, 28, 30, 35, 40,
];

function buildSpeedAxis(
  vMaxRpmKmh: number,
  density: DemandMatrixDensity,
): number[] {
  const safeMax = Number.isFinite(vMaxRpmKmh) && vMaxRpmKmh > 0 ? vMaxRpmKmh : 80;
  if (density === 'standard') {
    const cap = Math.min(160, Math.max(60, Math.ceil(safeMax / 10) * 10 + 10));
    const speeds = [5, 10, 15, 20];
    for (let v = 30; v <= cap; v += 10) {
      speeds.push(v);
    }
    return speeds;
  }

  const cap = Math.min(150, Math.max(60, Math.ceil(safeMax / 5) * 5 + 5));
  const speeds: number[] = [];
  for (let v = 5; v <= Math.min(cap, 100); v += 5) {
    speeds.push(v);
  }
  for (let v = 110; v <= cap; v += 10) {
    speeds.push(v);
  }
  return speeds;
}

export function computeDemandMatrix(
  physics: VehiclePhysicsParams,
  mu: number,
  alpha: number,
  mode: DemandMatrixMode = 'peak',
  density: DemandMatrixDensity = 'standard',
): DemandMatrixResult {
  const validation = validatePhysicsInvariants(physics, alpha);
  const emptyCounts: Record<DemandCellStatus, number> = {
    ok: 0,
    torque: 0,
    power: 0,
    adhesion: 0,
    rpm: 0,
  };

  if (!validation.valid) {
    return {
      valid: false,
      errors: validation.errors,
      warnings: validation.warnings,
      mode,
      density,
      massState: null,
      vMaxRpmKmh: 0,
      motorTorqueLimitNm: 0,
      motorPowerLimitKw: 0,
      motorMaxRpm: physics.motorMaxRpm,
      speedColumns: [],
      rows: [],
      statusCounts: emptyCounts,
      totalCells: 0,
      feasibleRatio: 0,
    };
  }

  const eff = validation.effectivePhysics;
  const massState = computeMassAndCg(eff, alpha);
  const wheelRadiusM = eff.wheelRadiusMm / 1000;
  const eta = eff.drivetrainEfficiency;
  const safeMu = Math.max(0.05, mu);

  const motorTorqueLimitNm =
    mode === 'peak' ? eff.motorPeakTorqueNm : eff.motorRatedTorqueNm;
  const motorPowerLimitKw =
    mode === 'peak' ? eff.motorPeakPowerKw : eff.motorRatedPowerKw;

  const vMaxRpmKmh =
    computeMaxRpmSpeedMs(eff.motorMaxRpm, eff.gearRatio, wheelRadiusM) * 3.6;

  const grades = density === 'standard' ? STANDARD_GRADES : FINE_GRADES;
  const speeds = buildSpeedAxis(vMaxRpmKmh, density);

  const speedColumns: DemandMatrixSpeedColumn[] = speeds.map((speedKmh) => {
    const motorRpm = computeMotorRpm(speedKmh / 3.6, eff.gearRatio, wheelRadiusM);
    return {
      speedKmh,
      motorRpm,
      exceedsMaxRpm: motorRpm > eff.motorMaxRpm + 1e-6,
    };
  });

  const statusCounts: Record<DemandCellStatus, number> = {
    ok: 0,
    torque: 0,
    power: 0,
    adhesion: 0,
    rpm: 0,
  };

  const rows: DemandMatrixRow[] = grades.map((gradePct) => {
    const { sinTheta, cosTheta } = gradePctToTrig(gradePct);
    const mgCosN = massState.totalMassKg * GRAVITY_MS2 * cosTheta;

    const staticForceN = computeDrivingResistanceN(
      0,
      sinTheta,
      cosTheta,
      massState.totalMassKg,
      eff.rollingResistance,
      eff.dragCoeff,
      eff.frontalAreaM2,
    );
    const staticMotorTorqueNm =
      (staticForceN * wheelRadiusM) / (eff.gearRatio * eta);

    const cells: DemandMatrixCell[] = speedColumns.map((col) => {
      const vMs = col.speedKmh / 3.6;
      const requiredForceN = computeDrivingResistanceN(
        vMs,
        sinTheta,
        cosTheta,
        massState.totalMassKg,
        eff.rollingResistance,
        eff.dragCoeff,
        eff.frontalAreaM2,
      );
      const requiredWheelTorqueNm = requiredForceN * wheelRadiusM;
      const requiredMotorTorqueNm =
        requiredWheelTorqueNm / (eff.gearRatio * eta);
      const requiredMotorPowerKw = (requiredForceN * vMs) / (eta * 1000);

      const { fzFrontN, fzRearN, wheelieWarning } = computeUphillAxleLoads(
        vMs,
        sinTheta,
        cosTheta,
        0,
        massState,
        eff.dragCoeff,
        eff.frontalAreaM2,
      );
      const adhesionLimitN = computeDriveAdhesionForceN(
        eff.driveType,
        safeMu,
        fzFrontN,
        fzRearN,
        mgCosN,
      );

      const availableMotorTorqueNm =
        col.motorRpm > 1e-6
          ? Math.min(
              motorTorqueLimitNm,
              (motorPowerLimitKw * MOTOR_POWER_TORQUE_CONST) / col.motorRpm,
            )
          : motorTorqueLimitNm;
      const availableMotorPowerKw =
        col.motorRpm > 1e-6
          ? Math.min(
              motorPowerLimitKw,
              (motorTorqueLimitNm * col.motorRpm) / MOTOR_POWER_TORQUE_CONST,
            )
          : 0;

      const torqueMarginPct =
        motorTorqueLimitNm > 0
          ? ((motorTorqueLimitNm - requiredMotorTorqueNm) / motorTorqueLimitNm) *
            100
          : -100;
      const powerMarginPct =
        motorPowerLimitKw > 0
          ? ((motorPowerLimitKw - requiredMotorPowerKw) / motorPowerLimitKw) *
            100
          : -100;
      const adhesionMarginPct =
        adhesionLimitN > 0
          ? ((adhesionLimitN - requiredForceN) / adhesionLimitN) * 100
          : -100;

      let status: DemandCellStatus = 'ok';
      if (col.exceedsMaxRpm) {
        status = 'rpm';
      } else if (requiredForceN > adhesionLimitN + 1e-6) {
        status = 'adhesion';
      } else if (requiredMotorTorqueNm > motorTorqueLimitNm + 1e-6) {
        status = 'torque';
      } else if (requiredMotorPowerKw > motorPowerLimitKw + 1e-6) {
        status = 'power';
      }

      statusCounts[status] += 1;

      const torqueRatio =
        motorTorqueLimitNm > 0 ? requiredMotorTorqueNm / motorTorqueLimitNm : 1;
      const powerRatio =
        motorPowerLimitKw > 0 ? requiredMotorPowerKw / motorPowerLimitKw : 1;
      const adhesionRatio =
        adhesionLimitN > 0 ? requiredForceN / adhesionLimitN : 1;
      const loadUtilization = Math.max(
        0,
        Math.min(1, Math.max(torqueRatio, powerRatio, adhesionRatio)),
      );

      return {
        gradePct,
        speedKmh: col.speedKmh,
        motorRpm: col.motorRpm,
        requiredForceN,
        requiredWheelTorqueNm,
        requiredMotorTorqueNm,
        requiredMotorPowerKw,
        adhesionLimitN,
        availableMotorTorqueNm,
        availableMotorPowerKw,
        torqueMarginPct,
        powerMarginPct,
        adhesionMarginPct,
        loadUtilization,
        wheelieWarning,
        status,
      };
    });

    return {
      gradePct,
      staticForceN,
      staticMotorTorqueNm,
      cells,
    };
  });

  const totalCells = rows.length * speedColumns.length;
  const feasibleRatio = totalCells > 0 ? statusCounts.ok / totalCells : 0;

  return {
    valid: true,
    errors: [],
    warnings: validation.warnings,
    mode,
    density,
    massState,
    vMaxRpmKmh,
    motorTorqueLimitNm,
    motorPowerLimitKw,
    motorMaxRpm: eff.motorMaxRpm,
    speedColumns,
    rows,
    statusCounts,
    totalCells,
    feasibleRatio,
  };
}

export const DEMAND_STATUS_LABEL: Record<DemandCellStatus, string> = {
  ok: '达标',
  torque: '扭矩不足',
  power: '功率不足',
  adhesion: '附着打滑',
  rpm: '超最高转速',
};

function csvEscape(v: string | number): string {
  const s = String(v);
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function buildDemandMatrixCsv(
  matrix: DemandMatrixResult,
  physics: VehiclePhysicsParams,
  mu: number,
): string {
  const modeLabel = matrix.mode === 'peak' ? '峰值外特性' : '额定外特性';
  const totalMassKg = matrix.massState?.totalMassKg ?? physics.curbWeightKg;
  const speedHeaders = matrix.speedColumns.map(
    (c) => `${c.speedKmh}km/h (${Math.round(c.motorRpm)}rpm)`,
  );

  const lines: string[] = [
    ['坡度-车速动力需求速查矩阵', modeLabel].map(csvEscape).join(','),
    [
      '整车总质量(kg)',
      totalMassKg.toFixed(0),
      '驱动形式',
      physics.driveType,
      '路面附着系数μ',
      mu.toFixed(2),
      '传动比',
      physics.gearRatio.toFixed(2),
      '传动效率',
      `${(physics.drivetrainEfficiency * 100).toFixed(1)}%`,
      '对照限值',
      `${matrix.motorTorqueLimitNm.toFixed(0)} N·m / ${matrix.motorPowerLimitKw.toFixed(1)} kW / ${matrix.motorMaxRpm.toFixed(0)} rpm`,
    ]
      .map(csvEscape)
      .join(','),
    '',
    '【表 1】所需电机功率 (kW)',
    ['坡度(%)', '静爬坡基准转矩(N·m)', ...speedHeaders].map(csvEscape).join(','),
    ...matrix.rows.map((row) =>
      [
        `${row.gradePct}%`,
        row.staticMotorTorqueNm.toFixed(1),
        ...row.cells.map((cell) => cell.requiredMotorPowerKw.toFixed(1)),
      ]
        .map(csvEscape)
        .join(','),
    ),
    '',
    '【表 2】所需电机转矩 (N·m)',
    ['坡度(%)', '静爬坡基准转矩(N·m)', ...speedHeaders].map(csvEscape).join(','),
    ...matrix.rows.map((row) =>
      [
        `${row.gradePct}%`,
        row.staticMotorTorqueNm.toFixed(1),
        ...row.cells.map((cell) => cell.requiredMotorTorqueNm.toFixed(1)),
      ]
        .map(csvEscape)
        .join(','),
    ),
    '',
    '【表 3】工况达标与瓶颈判定',
    ['坡度(%)', '静爬坡基准转矩(N·m)', ...speedHeaders].map(csvEscape).join(','),
    ...matrix.rows.map((row) =>
      [
        `${row.gradePct}%`,
        row.staticMotorTorqueNm.toFixed(1),
        ...row.cells.map((cell) => DEMAND_STATUS_LABEL[cell.status]),
      ]
        .map(csvEscape)
        .join(','),
    ),
  ];

  return `\uFEFF${lines.join('\r\n')}`;
}

export function exportDemandMatrixCsv(
  matrix: DemandMatrixResult,
  physics: VehiclePhysicsParams,
  mu: number,
  now = new Date(),
): void {
  const modeSlug = matrix.mode === 'peak' ? '峰值' : '额定';
  const fileBase = buildReportFileBase('坡度车速需求矩阵', modeSlug, now);
  const content = buildDemandMatrixCsv(matrix, physics, mu);
  saveTextReport(`${fileBase}.csv`, content, 'text/csv');
}
