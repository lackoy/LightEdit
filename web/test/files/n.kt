fun <T> List<T>.second() = this[1]
fun interface Go { fun run() }
@JvmInline value class Id(val n: Int)
class Outer {
  inner class In
  fun `reads well`() {}
}
