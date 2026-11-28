'use client';

import { Button } from '../ui/Button';
import { TextField } from '../ui/Fields';
import { Sheet } from '../ui/Sheet';

/**
 * `[+]` 링크 저장 시트. 주소 칸 하나 + 저장. 키보드의 완료가 곧 저장이다.
 * 붙여넣기 버튼을 두지 않는다 - iOS는 `clipboard.readText()`마다 시스템 말풍선을 띄워 한 탭이 는다.
 * 저장하는 동안 시트는 열려 있다 - 서버가 제목을 가져오다 실패하면 시트 안에서 말한다.
 */
export function LinkSheet({
  open,
  url,
  onUrl,
  valid,
  busy,
  error,
  onSave,
  onClose,
}: {
  open: boolean;
  url: string;
  onUrl: (v: string) => void;
  /** 다듬은 주소가 저장할 수 있는 모양인가. 치는 중이라 틀려도 오류를 띄우지 않고 버튼만 끈다 */
  valid: boolean;
  busy: boolean;
  error: string | null;
  onSave: () => void;
  onClose: () => void;
}) {
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="링크 저장"
      className="reading-sheet"
      footer={
        <Button
          variant="primary"
          block
          type="submit"
          form="reading-link-form"
          disabled={!valid}
          busy={busy}
          busyLabel="저장 중"
        >
          저장
        </Button>
      }
    >
      <form
        id="reading-link-form"
        // 스킴 없이 친 주소(example.com)를 브라우저의 url 검사가 막지 않게 - 다듬기는 우리가 한다
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          onSave();
        }}
      >
        <TextField
          label="주소"
          data-autofocus
          type="url"
          inputMode="url"
          autoCapitalize="none"
          autoCorrect="off"
          autoComplete="off"
          spellCheck={false}
          enterKeyHint="done"
          placeholder="https://"
          value={url}
          disabled={busy}
          error={error}
          onChange={(e) => onUrl(e.target.value)}
        />
      </form>
    </Sheet>
  );
}
