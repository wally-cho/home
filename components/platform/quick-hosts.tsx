import { WalletEntryHost } from '../wallet/EntryHostServer';
import { TodoHost } from '../todo/TodoHostServer';
import { ReadingHost } from '../reading/ReadingHost';

/**
 * 빠른 실행 시트의 등록부(서버). 영역 표의 `quick.sheet` 키 → 그 시트를 그리는 호스트.
 * 호스트는 재료를 읽어 시트를 마운트하고, 시트는 클라이언트 등록부(`useRegisterQuick`)에
 * 같은 키로 자신을 올린다. 영역 레이아웃과 허브가 이 표를 같이 쓴다.
 *
 * 영역을 붙일 때 빠른 실행이 있으면 여기에 한 줄.
 */
/** 호스트는 재료를 기다리지 않고 자식을 바로 그린다(약속을 시트에 넘긴다) - 허브를 막지 않는다 */
export type QuickHost = (props: { ym?: string; children: React.ReactNode }) => React.ReactNode;

export const QUICK_HOSTS: Record<string, QuickHost> = {
  entry: WalletEntryHost,
  todo: TodoHost,
  reading: ReadingHost,
};

/** 키 목록의 호스트를 겹쳐 감싼다. 등록되지 않은 키는 건너뛴다 */
export function withQuickHosts(
  keys: string[],
  children: React.ReactNode,
  ym?: string,
): React.ReactNode {
  return keys.reduceRight<React.ReactNode>((inner, key) => {
    const Host = QUICK_HOSTS[key];
    return Host ? <Host ym={ym}>{inner}</Host> : inner;
  }, children);
}
