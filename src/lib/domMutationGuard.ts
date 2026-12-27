/** Phần tử con trực tiếp của `parent` đang chứa `node`, nếu có. */
function topWrapper(parent: Node, node: Node): Node | null {
  let anchor: Node | null = node.parentNode
  while (anchor && anchor.parentNode !== parent) anchor = anchor.parentNode
  return anchor
}

/**
 * Google Dịch và một số tiện ích trình duyệt tự bọc/di chuyển chữ trong trang. Khi
 * React cập nhật đúng đoạn chữ đó, removeChild/insertBefore ném NotFoundError và cả
 * trang thành trắng. Ở đây chỉ bỏ qua thao tác trên nút không còn đúng chỗ; mọi
 * thao tác hợp lệ vẫn chạy như cũ.
 */
export function installDomMutationGuard(nodePrototype: Node): void {
  const originalRemoveChild = nodePrototype.removeChild
  nodePrototype.removeChild = function removeChild<T extends Node>(this: Node, child: T): T {
    if (child && child.parentNode !== this) {
      console.warn('[dom-guard] removeChild: nút đã bị công cụ ngoài di chuyển')
      // Google Dịch bọc từng đoạn chữ trong <font>: gỡ cả phần bọc để không sót chữ cũ.
      const wrapper = topWrapper(this, child)
      if (wrapper?.nodeName === 'FONT') originalRemoveChild.call(this, wrapper)
      return child
    }
    return originalRemoveChild.call(this, child) as T
  }

  const originalInsertBefore = nodePrototype.insertBefore
  nodePrototype.insertBefore = function insertBefore<T extends Node>(this: Node, node: T, reference: Node | null): T {
    if (reference && reference.parentNode !== this) {
      console.warn('[dom-guard] insertBefore: mốc chèn đã bị công cụ ngoài di chuyển')
      // Google Dịch bọc chữ trong <font>: chèn trước phần tử bọc nếu nó vẫn nằm trong nút cha.
      return originalInsertBefore.call(this, node, topWrapper(this, reference)) as T
    }
    return originalInsertBefore.call(this, node, reference) as T
  }
}
