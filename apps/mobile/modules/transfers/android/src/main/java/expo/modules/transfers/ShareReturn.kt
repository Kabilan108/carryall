package expo.modules.transfers

internal class ShareReturn {
  private var batch: String? = null
  private val visible = mutableSetOf<Any>()

  fun expect(batch: String) {
    if (visible.isEmpty()) this.batch = batch
  }

  fun shown(screen: Any) {
    visible.add(screen)
  }

  fun hidden(screen: Any, recreating: Boolean) {
    if (visible.remove(screen) && visible.isEmpty() && !recreating) batch = null
  }

  fun take(batch: String): Boolean {
    if (this.batch != batch) return false
    this.batch = null
    return true
  }
}

internal val shareReturn = ShareReturn()
