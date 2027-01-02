package expo.modules.transfers

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ShareReturnTest {
  private val share = ShareReturn()

  @Test fun returnsOnceForTheShareThatOpenedCarryall() {
    share.expect("share")
    share.shown("main")
    assertFalse(share.take("older draft"))
    assertTrue(share.take("share"))
    assertFalse(share.take("share"))
  }

  @Test fun returnsAgainForAWarmShare() {
    share.shown("main")
    share.hidden("main", recreating = false)
    share.expect("share")
    share.shown("main")
    assertTrue(share.take("share"))
  }

  @Test fun leavingCarryallEndsTheReturn() {
    share.expect("share")
    share.shown("main")
    share.hidden("main", recreating = false)
    share.shown("main")
    assertFalse(share.take("share"))
  }

  @Test fun changingScreensOrRecreatingOneKeepsTheReturn() {
    share.expect("share")
    share.shown("first")
    share.shown("second")
    share.hidden("first", recreating = false)
    share.hidden("second", recreating = true)
    share.shown("recreated")
    assertTrue(share.take("share"))
  }

  @Test fun staysWhenCarryallWasAlreadyOnScreen() {
    share.shown("main")
    share.expect("share")
    assertFalse(share.take("share"))
  }

  @Test fun aLaterShareReplacesAnAbandonedOne() {
    share.expect("abandoned")
    share.shown("main")
    share.hidden("main", recreating = false)
    share.expect("later")
    share.shown("main")
    assertFalse(share.take("abandoned"))
    assertTrue(share.take("later"))
  }
}
