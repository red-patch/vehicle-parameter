import type { FieldRecorderStatus } from '../survey/useFieldRecorder';
import { IconMic } from './Icons';

const labels = {
    starting: '正在准备录音', recording: '现场录音中', paused: '录音已暂停', saving: '正在保存录音',
};

export default function RecordingReturn({ status, onReturn }: {
    status: FieldRecorderStatus;
    onReturn: () => void;
}) {
    if (status === 'idle') return null;
    return (
        <button type="button" className="m-recording-return" onClick={onReturn}>
            <IconMic size={18} /><strong>{labels[status]}</strong><span>返回调研</span>
        </button>
    );
}
