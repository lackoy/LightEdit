trait Drive { fn go(&self); }
struct Car { wheels: u8 }
impl Drive for Car { fn go(&self) {} }
fn main() {}
